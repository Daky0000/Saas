import { randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { CreditError, ledger, lockWallet, transaction, walletTable, creditAllowance, reconcilePlanAllowance, type CreditMode } from './creditAccounting.ts';
import { creditFeature } from './creditCatalog.ts';

export async function reserveRefund(pool: Pool, reference: string, adminId: string, reason: string) {
  return transaction(pool,async client=>{
    const order = (await client.query('SELECT * FROM paystack_orders WHERE reference=$1 FOR UPDATE',[reference])).rows[0];
    if (!order?.fulfilled_at || order.status !== 'successful') throw new CreditError('A verified purchase is required',409);
    if (!creditFeature('refunds',order.mode)) throw new CreditError('Refunds are disabled for this payment mode',503);
    await lockWallet(client,order.user_id,order.mode);
    const existing = (await client.query('SELECT * FROM credit_refunds WHERE order_reference=$1',[reference])).rows[0];
    if (existing) return existing;
    if (order.kind === 'plan') {
      const { rows } = await client.query('INSERT INTO credit_refunds(id,order_reference,mode,admin_id,reason) VALUES($1,$2,$3,$4,$5) RETURNING *',
        [randomUUID(), reference, order.mode, adminId, reason]);
      await client.query("INSERT INTO audit_logs(id,user_id,action,changes) VALUES($1,$2,'admin_plan_refund_requested',$3::jsonb)",
        [randomUUID(), adminId, JSON.stringify({ reference, reason })]);
      return rows[0];
    }
    const lot = (await client.query('SELECT * FROM credit_lots WHERE order_reference=$1 FOR UPDATE',[reference])).rows[0];
    if (!lot || lot.legacy || lot.remaining !== lot.quantity || lot.reserved) throw new CreditError('Only completely unused purchases can be refunded',409);
    const id = randomUUID();
    await client.query('UPDATE credit_lots SET reserved=true WHERE id=$1',[lot.id]);
    await client.query(`UPDATE ${walletTable(order.mode)} SET reserved_credits=reserved_credits+$2 WHERE user_id=$1`,[order.user_id,lot.remaining]);
    const { rows } = await client.query('INSERT INTO credit_refunds(id,order_reference,mode,admin_id,reason) VALUES($1,$2,$3,$4,$5) RETURNING *',[id,reference,order.mode,adminId,reason]);
    await client.query("INSERT INTO audit_logs(id,user_id,action,changes) VALUES($1,$2,'admin_credit_refund_requested',$3::jsonb)",[randomUUID(),adminId,JSON.stringify({ reference,mode:order.mode,reason })]);
    await ledger(client,order.user_id,order.mode,0,(await client.query(`SELECT credits FROM ${walletTable(order.mode)} WHERE user_id=$1`,[order.user_id])).rows[0].credits,'refund_reserved',{ reference,reason,adminId });
    return rows[0];
  });
}
export async function applyRefund(pool: Pool, reference: string, mode: CreditMode, status: string, providerId?: string, external = false) {
  if (!['pending','processing','needs-attention','failed','processed','dispute'].includes(status)) throw new CreditError('Invalid refund status');
  return transaction(pool,async client=>{
    const order = (await client.query('SELECT * FROM paystack_orders WHERE reference=$1 FOR UPDATE',[reference])).rows[0];
    if (!order?.fulfilled_at || order.mode !== mode) throw new CreditError('Refund purchase not found',404);
    if (order.kind === 'plan') return applyPlanRefund(client, order, status, providerId);
    const wallet = await lockWallet(client,order.user_id,mode);
    const lot = (await client.query('SELECT * FROM credit_lots WHERE order_reference=$1 FOR UPDATE',[reference])).rows[0];
    let refund = (await client.query('SELECT * FROM credit_refunds WHERE order_reference=$1 FOR UPDATE',[reference])).rows[0];
    if (refund?.status === 'processed') return;
    if (!refund) {
      await client.query(`INSERT INTO credit_refunds(id,order_reference,mode,reason,status) VALUES($1,$2,$3,'External provider reversal','pending')`,[randomUUID(),reference,mode]);
      refund = { status:'pending' };
    }
    const consumed = !lot || lot.remaining !== lot.quantity || lot.legacy;
    if (external || status === 'dispute' || consumed) {
      await client.query(`INSERT INTO credit_incidents(id,user_id,mode,reference,reason) VALUES($1,$2,$3,$4,$5) ON CONFLICT(mode,reference,reason) DO NOTHING`,[randomUUID(),order.user_id,mode,reference,status === 'dispute' ? 'Payment disputed' : 'External refund reconciliation']);
    }
    if (consumed || status === 'dispute') {
      await client.query(`UPDATE ${walletTable(mode)} SET spending_blocked=true WHERE user_id=$1`,[order.user_id]);
      if (lot && !lot.reserved && lot.remaining>0) {
        await client.query('UPDATE credit_lots SET reserved=true WHERE id=$1',[lot.id]);
        await client.query(`UPDATE ${walletTable(mode)} SET reserved_credits=reserved_credits+$2 WHERE user_id=$1`,[order.user_id,lot.remaining]);
      }
      await client.query('UPDATE credit_refunds SET status=$2,provider_refund_id=COALESCE($3,provider_refund_id),updated_at=NOW() WHERE order_reference=$1',[reference,status,providerId || null]);
      return;
    }
    let reserved = lot.reserved;
    if (status !== 'failed' && !reserved) {
      await client.query('UPDATE credit_lots SET reserved=true WHERE id=$1',[lot.id]);
      await client.query(`UPDATE ${walletTable(mode)} SET reserved_credits=reserved_credits+$2 WHERE user_id=$1`,[order.user_id,lot.quantity]);
      reserved = true;
    }
    if (status === 'processed') {
      await client.query('UPDATE credit_lots SET remaining=0,reserved=false WHERE id=$1',[lot.id]);
      await client.query(`UPDATE ${walletTable(mode)} SET credits=credits-$2,purchased_credits=purchased_credits-$2,reserved_credits=reserved_credits-$2 WHERE user_id=$1`,[order.user_id,lot.quantity]);
      await ledger(client,order.user_id,mode,-lot.quantity,Number(wallet.credits)-lot.quantity,'refund_processed',{ reference,refundId:providerId });
      await client.query("UPDATE paystack_orders SET status='refunded' WHERE reference=$1",[reference]);
      if(mode==='live') await client.query("UPDATE billing_invoices SET status='refunded' WHERE paystack_reference=$1",[reference]);
    } else if(status === 'failed' && reserved) {
      await client.query('UPDATE credit_lots SET reserved=false WHERE id=$1',[lot.id]);
      await client.query(`UPDATE ${walletTable(mode)} SET reserved_credits=reserved_credits-$2 WHERE user_id=$1`,[order.user_id,lot.quantity]);
      await ledger(client,order.user_id,mode,0,Number(wallet.credits),'refund_failed',{ reference });
    }
    await client.query('UPDATE credit_refunds SET status=$2,provider_refund_id=COALESCE($3,provider_refund_id),updated_at=NOW() WHERE order_reference=$1',[reference,status,providerId || null]);
  });
}

async function applyPlanRefund(client: PoolClient, order: any, status: string, providerId?: string) {
  const previousRefund = (await client.query('SELECT * FROM credit_refunds WHERE order_reference=$1 FOR UPDATE', [order.reference])).rows[0];
  if (previousRefund?.status === 'processed') return;
  await client.query(`INSERT INTO credit_refunds(id,order_reference,mode,reason,status,provider_refund_id)
    VALUES($1,$2,$3,'Plan payment reconciliation',$4,$5) ON CONFLICT(order_reference) DO UPDATE
    SET status=EXCLUDED.status,provider_refund_id=COALESCE(EXCLUDED.provider_refund_id,credit_refunds.provider_refund_id),updated_at=NOW()`,
    [randomUUID(), order.reference, order.mode, status, providerId || null]);
  if (!['processed','dispute'].includes(status)) return;
  const table = order.mode === 'live' ? 'subscriptions' : 'paystack_sandbox_accounts';
  await client.query('SELECT id FROM users WHERE id=$1 FOR UPDATE', [order.user_id]);
  const sub = (await client.query(`SELECT * FROM ${table} WHERE user_id=$1 FOR UPDATE`, [order.user_id])).rows[0];
  const matches = sub?.payment_reference === order.reference;
  if (order.mode === 'test' && matches) {
    const previous = order.previous_subscription;
    await client.query('UPDATE paystack_sandbox_accounts SET plan_id=$2,current_period_end=$3,payment_reference=$4 WHERE user_id=$1',
      [order.user_id,previous?.plan_id || null,previous?.current_period_end || new Date(),previous?.payment_reference || null]);
  } else
  if (matches) {
    const previousAllowance = await creditAllowance(client,order.user_id);
    // A later purchase or a manual grant must never be revoked by an older refund.
    const previous = order.previous_subscription;
    const priorOrder = previous?.payment_reference
      ? (await client.query('SELECT status FROM paystack_orders WHERE reference=$1', [previous.payment_reference])).rows[0] : null;
    if (previous && previous.status === 'active' && (!previous.payment_reference || priorOrder?.status === 'successful') &&
        previous.current_period_end && new Date(previous.current_period_end).getTime() > Date.now()) {
      await client.query(`UPDATE subscriptions SET plan_id=$2,status='active',current_period_start=$3,current_period_end=$4,
        payment_reference=$5,cancel_at_period_end=$6,canceled_at=$7,updated_at=NOW() WHERE user_id=$1`,
        [order.user_id, previous.plan_id, previous.current_period_start, previous.current_period_end, previous.payment_reference || null,
          Boolean(previous.cancel_at_period_end), previous.canceled_at || null]);
      await client.query('UPDATE users SET plan_id=$2 WHERE id=$1', [order.user_id, previous.plan_id]);
    } else {
      await client.query("UPDATE subscriptions SET status='canceled',current_period_end=NOW(),canceled_at=NOW(),updated_at=NOW() WHERE user_id=$1", [order.user_id]);
      await client.query('UPDATE users SET plan_id=NULL WHERE id=$1', [order.user_id]);
    }
    await reconcilePlanAllowance(client,order.user_id,previousAllowance,true);
  } else {
    await client.query(`INSERT INTO credit_incidents(id,user_id,mode,reference,reason) VALUES($1,$2,$3,$4,'Historical plan reversal requires entitlement review')
      ON CONFLICT(mode,reference,reason) DO NOTHING`, [randomUUID(), order.user_id, order.mode, order.reference]);
  }
  const paymentStatus = status === 'processed' ? 'refunded' : 'disputed';
  await client.query('UPDATE paystack_orders SET status=$2,updated_at=NOW() WHERE reference=$1', [order.reference, paymentStatus]);
  if (order.mode === 'live') await client.query('UPDATE billing_invoices SET status=$2 WHERE paystack_reference=$1', [order.reference, paymentStatus]);
}
