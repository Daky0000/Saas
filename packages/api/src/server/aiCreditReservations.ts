import { randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import { account, creditAllowance, CreditError, debitWithinTransaction, holdCredits, releaseHeldCredits, transaction } from './creditAccounting.ts';

/** Durable holds prevent concurrent provider calls from spending the same wallet. */
export async function reserveAICredits(pool: Pool, userId: string, quantity: number, reason: string) {
  if (!Number.isSafeInteger(quantity) || quantity < 1) throw new CreditError('Invalid credit reservation');
  await account(pool, userId, await creditAllowance(pool, userId));
  const id = randomUUID();
  await transaction(pool, async client => {
    await holdCredits(client, userId, quantity);
    await client.query(`INSERT INTO ai_credit_reservations(id,user_id,quantity,reason,status)
      VALUES($1,$2,$3,$4,'prepared')`, [id, userId, quantity, reason.slice(0, 60)]);
  });
  return id;
}

export async function submitAIReservation(pool: Pool, id: string) {
  const result = await pool.query("UPDATE ai_credit_reservations SET status='submitted',updated_at=NOW() WHERE id=$1 AND status='prepared' RETURNING id", [id]);
  if (!result.rows.length) throw new CreditError('Credit reservation is not ready', 409);
}

export async function settleAIReservation(pool: Pool, id: string, actual: number, meta: Record<string, unknown> = {}) {
  if (!Number.isSafeInteger(actual) || actual < 0) throw new CreditError('Invalid settlement');
  return transaction(pool, async client => {
    const row = (await client.query('SELECT * FROM ai_credit_reservations WHERE id=$1 FOR UPDATE', [id])).rows[0];
    if (!row) throw new CreditError('Credit reservation not found', 404);
    if (row.status === 'settled') return;
    if (!['submitted', 'unknown'].includes(row.status)) throw new CreditError('Credit reservation cannot be settled', 409);
    if (actual > row.quantity) throw new CreditError('Provider usage exceeds the credit reservation', 409);
    await releaseHeldCredits(client, row.user_id, row.quantity);
    if (actual) await debitWithinTransaction(client, row.user_id, actual, row.reason, { ...meta, reservationId: id });
    await client.query("UPDATE ai_credit_reservations SET status='settled',actual_credits=$2,meta=$3::jsonb,updated_at=NOW() WHERE id=$1", [id, actual, JSON.stringify(meta)]);
  });
}

export async function failAIReservation(pool: Pool, id: string, error: unknown, definitive = false) {
  await transaction(pool, async client => {
    const row = (await client.query('SELECT * FROM ai_credit_reservations WHERE id=$1 FOR UPDATE', [id])).rows[0];
    if (!row || ['settled', 'released'].includes(row.status)) return;
    const status = definitive || row.status === 'prepared' ? 'released' : 'unknown';
    if (status === 'released') await releaseHeldCredits(client, row.user_id, row.quantity);
    await client.query('UPDATE ai_credit_reservations SET status=$2,last_error=$3,updated_at=NOW() WHERE id=$1',
      [id, status, (error instanceof Error ? error.message : 'Provider operation failed').slice(0, 300)]);
  });
}

/** Only unsubmitted holds are safe to release automatically after a crash. */
export async function recoverPreparedAIReservations(pool: Pool) {
  await transaction(pool, async client => {
    const { rows } = await client.query("SELECT * FROM ai_credit_reservations WHERE status='prepared' AND updated_at<NOW()-INTERVAL '30 minutes' FOR UPDATE SKIP LOCKED LIMIT 50");
    for (const row of rows) {
      await releaseHeldCredits(client,row.user_id,row.quantity);
      await client.query("UPDATE ai_credit_reservations SET status='released',last_error='Expired before provider submission',updated_at=NOW() WHERE id=$1",[row.id]);
    }
  });
}

export function isDefinitiveProviderFailure(error: any) {
  const status = Number(error?.status || error?.response?.status);
  return status >= 400 && status < 500 && status !== 408;
}

export async function withPaidGeneration<T extends { error?: string | null; url?: string | null; final_url?: string | null }>(
  pool: Pool, userId: string, credits: number, reason: string, generate: () => Promise<T>,
): Promise<T> {
  const id = await reserveAICredits(pool, userId, credits, reason);
  try {
    await submitAIReservation(pool, id);
    const result = await generate();
    if (result.error || !(result.url || result.final_url)) throw new Error(result.error || 'Provider returned no deliverable');
    await settleAIReservation(pool, id, credits, { url:result.url || result.final_url });
    return result;
  } catch(error) {
    await failAIReservation(pool, id, error, isDefinitiveProviderFailure(error));
    throw error;
  }
}
