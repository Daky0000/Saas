import { randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import { CreditError, transaction } from './creditAccounting.ts';
import { planEntitlements } from './planEntitlements.ts';

type PublishResult = { status:string;platformPostId?:string;error?:string;retryable?:boolean };

/** Reserve capacity before a remote publication, including concurrent API replicas. */
export async function publishWithinQuota(pool: Pool, userId: string, postId: string, platform: string, publish: () => Promise<PublishResult>): Promise<PublishResult> {
  const id = randomUUID();
  try {
    await transaction(pool, async client => {
      await client.query('SELECT id FROM users WHERE id=$1 FOR UPDATE', [userId]);
      const limits = await planEntitlements(client, userId);
      const usage = (await client.query(`SELECT COUNT(*)::int AS count FROM publishing_quota_usage
        WHERE user_id=$1 AND period_start=date_trunc('month',NOW())::date AND status<>'failed'`, [userId])).rows[0];
      if (limits.posts !== null && usage.count>=limits.posts) throw new CreditError('Monthly publishing limit reached. Upgrade your plan to publish more posts.',402);
      await client.query(`INSERT INTO publishing_quota_usage(id,user_id,post_id,platform,period_start,status)
        VALUES($1,$2,$3,$4,date_trunc('month',NOW())::date,'reserved')`, [id,userId,postId,platform]);
    });
  } catch(error) {
    return { status:'failed',error:error instanceof CreditError ? error.message : 'Publishing quota is unavailable',retryable:!(error instanceof CreditError) };
  }
  try {
    const result = await publish();
    const status = result.status==='published' ? 'published' : result.retryable ? 'unknown' : 'failed';
    await pool.query('UPDATE publishing_quota_usage SET status=$2,updated_at=NOW() WHERE id=$1', [id,status]);
    return result;
  } catch(error) {
    // Ambiguous remote outcomes retain capacity until an operator reconciles them.
    await pool.query("UPDATE publishing_quota_usage SET status='unknown',updated_at=NOW() WHERE id=$1", [id]);
    throw error;
  }
}
