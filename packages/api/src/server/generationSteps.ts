import { ProviderGenerationError } from './providerGenerationError.ts';
import type { Pool } from 'pg';
import { reserveAICredits, submitAIReservation, settleAIReservation, failAIReservation } from './aiCreditReservations.ts';

export class GenerationRejectedError extends Error {}

/** A provider operation is claimed once. Uncertain delivery requires reconciliation, never an automatic paid replay. */
export async function runGenerationStep<T>(pool:Pool, input:{id:string;userId:string;maximum:number;reason:string;meta:Record<string,unknown>},
  generate:()=>Promise<{value:T;cost:number}>) :Promise<T> {
  const prior=(await pool.query('SELECT s.*,r.status AS reservation_status FROM ai_generation_steps s LEFT JOIN ai_credit_reservations r ON r.id=s.reservation_id WHERE s.id=$1 AND s.user_id=$2',[input.id,input.userId])).rows[0];
  if(prior?.status==='complete') {
    await settleAIReservation(pool,prior.reservation_id,Number(prior.actual_credits),input.meta);
    return prior.result as T;
  }
  if(prior?.reservation_status==='released' && prior.status==='claiming') {
    const removed=await pool.query("DELETE FROM ai_generation_steps WHERE id=$1 AND user_id=$2 AND reservation_id=$3 AND status='claiming' RETURNING id",[input.id,input.userId,prior.reservation_id]);
    if(!removed.rows.length)throw new Error('This generation is already being recovered.');
  } else if(prior)throw new Error('A previous generation has an uncertain outcome. Review its reservation before retrying.');
  const claimed=await pool.query("INSERT INTO ai_generation_steps(id,user_id,status) VALUES($1,$2,'claiming') ON CONFLICT(id) DO NOTHING RETURNING id",[input.id,input.userId]);
  if(!claimed.rows.length)throw new Error('This generation is already claimed by another worker.');
  let reservation:string|undefined;
  let submitted=false;
  try {
    reservation=await reserveAICredits(pool,input.userId,input.maximum,input.reason);
    await pool.query('UPDATE ai_generation_steps SET reservation_id=$2 WHERE id=$1',[input.id,reservation]);
    await submitAIReservation(pool,reservation);submitted=true;
    const result=await generate();
    if(!Number.isSafeInteger(result.cost)||result.cost<0||result.cost>input.maximum)throw new Error('Generation cost exceeds approved reservation.');
    await pool.query("UPDATE ai_generation_steps SET result=$2::jsonb,actual_credits=$3,status='complete',updated_at=NOW() WHERE id=$1",[input.id,JSON.stringify(result.value),result.cost]);
    await settleAIReservation(pool,reservation,result.cost,input.meta);
    return result.value;
  } catch(error) {
    const rejected=error instanceof GenerationRejectedError || (error instanceof ProviderGenerationError && error.definitive);
    if(reservation)await failAIReservation(pool,reservation,error,!submitted || rejected);
    // No provider submission: retry is safe after a top-up or a database recovery.
    if(!submitted || rejected)await pool.query("DELETE FROM ai_generation_steps WHERE id=$1 AND status='claiming'",[input.id]);
    throw error;
  }
}
