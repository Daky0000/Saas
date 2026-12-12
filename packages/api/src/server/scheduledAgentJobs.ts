import { randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import { logger } from '../logger.ts';

/** Claim each UTC schedule slot once, including the latest slot missed during downtime. */
export async function runScheduledAgentJobs(pool: Pool, run: (userId: string, agentKey: string) => Promise<void>) {
  await pool.query(`WITH slots AS (
    SELECT s.*, CASE WHEN frequency='weekly' THEN
      (date_trunc('day',NOW() AT TIME ZONE 'UTC') -
        ((EXTRACT(DOW FROM NOW() AT TIME ZONE 'UTC')::int-run_day+7)%7)*INTERVAL '1 day' + run_hour*INTERVAL '1 hour') AT TIME ZONE 'UTC'
      ELSE (date_trunc('day',NOW() AT TIME ZONE 'UTC') + run_hour*INTERVAL '1 hour') AT TIME ZONE 'UTC' END AS candidate
    FROM user_agent_schedules s WHERE enabled AND frequency IN ('daily','weekly')
  ), due AS (
    SELECT *,CASE WHEN candidate>NOW() THEN candidate-CASE WHEN frequency='weekly' THEN INTERVAL '7 days' ELSE INTERVAL '1 day' END ELSE candidate END AS slot
    FROM slots
  ), claimed AS (
    UPDATE user_agent_schedules s SET last_scheduled_run_at=d.slot,updated_at=NOW()
    FROM due d WHERE s.id=d.id AND s.enabled AND
      (s.last_scheduled_run_at IS NULL OR s.last_scheduled_run_at<d.slot)
    RETURNING s.id,s.user_id,s.agent_key,s.last_scheduled_run_at
  ) INSERT INTO scheduled_agent_executions(id,schedule_id,user_id,agent_key,scheduled_for)
    SELECT gen_random_uuid(),id,user_id,agent_key,last_scheduled_run_at FROM claimed
    ON CONFLICT(schedule_id,scheduled_for) DO NOTHING`);
  // An interrupted provider call is ambiguous. Do not automatically call it again.
  await pool.query("UPDATE scheduled_agent_executions SET status='unknown',last_error='Worker interrupted; review before retrying' WHERE status='running' AND updated_at<NOW()-INTERVAL '30 minutes'");
  for (let i = 0; i < 20; i++) {
    const token = randomUUID();
    const { rows } = await pool.query(`WITH due AS (
      SELECT e.id FROM scheduled_agent_executions e JOIN user_agent_schedules s ON s.id=e.schedule_id
      WHERE e.status='pending' AND s.enabled ORDER BY e.scheduled_for FOR UPDATE OF e SKIP LOCKED LIMIT 1
    ) UPDATE scheduled_agent_executions e SET status='running',claim_token=$1,updated_at=NOW()
      FROM due WHERE e.id=due.id RETURNING e.*`, [token]);
    const job = rows[0];
    if (!job) break;
    const heartbeat = setInterval(() => {
      void pool.query("UPDATE scheduled_agent_executions SET updated_at=NOW() WHERE id=$1 AND claim_token=$2 AND status='running'", [job.id, token])
        .catch(err => logger.error({ err, jobId: job.id }, 'agent_heartbeat_failed'));
    }, 60_000);
    try {
      await run(job.user_id, job.agent_key);
      await pool.query("UPDATE scheduled_agent_executions SET status='completed',updated_at=NOW(),last_error=NULL WHERE id=$1 AND claim_token=$2 AND status='running'", [job.id, token]);
    } catch (error) {
      await pool.query("UPDATE scheduled_agent_executions SET status='failed',updated_at=NOW(),last_error=$3 WHERE id=$1 AND claim_token=$2 AND status='running'",
        [job.id, token, (error instanceof Error ? error.message : 'Agent failed').slice(0, 300)]);
      logger.error({ err: error, jobId: job.id }, 'scheduled_agent_failed');
    } finally { clearInterval(heartbeat); }
  }
}
