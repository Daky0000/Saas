import express from 'express';
import { randomUUID } from 'node:crypto';
import { CAMPAIGN_BATCH_SIZE, campaignSlots, normalizeCampaign, type CampaignSpec } from './campaignPlanning.ts';
import { logger } from '../logger.ts';
import { ensureChatTables } from './chatActions.ts';

type Query=(sql:string,params?:any[])=>Promise<{rows:any[]}>;
export interface CampaignDeps {
  query:Query;requireAuth:(req:any,res:any)=>{userId:string}|null;
  estimate:(spec:CampaignSpec)=>{credits:number;lines:string[]};
  plan:(spec:CampaignSpec,slots:ReturnType<typeof campaignSlots>,userId:string)=>Promise<any[]>;
  run:(id:string,userId:string,args:any,prior:any)=>Promise<void>;
}
export async function ensureCampaignTables(query:Query) {
  await ensureChatTables(query);
  await query(`CREATE TABLE IF NOT EXISTS content_campaigns(
    id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,spec JSONB NOT NULL,
    status TEXT NOT NULL DEFAULT 'quoted',total INTEGER NOT NULL,cursor INTEGER NOT NULL DEFAULT 0,
    estimated_credits INTEGER NOT NULL,credits_used INTEGER NOT NULL DEFAULT 0,
    lease_token TEXT,lease_until TIMESTAMPTZ,last_error TEXT,created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
    CREATE TABLE IF NOT EXISTS content_campaign_batches(
    id TEXT PRIMARY KEY,campaign_id TEXT NOT NULL REFERENCES content_campaigns(id) ON DELETE CASCADE,
    offset_index INTEGER NOT NULL,action_id TEXT NOT NULL,args JSONB,status TEXT NOT NULL DEFAULT 'pending',
    UNIQUE(campaign_id,offset_index));
    CREATE INDEX IF NOT EXISTS content_campaigns_due ON content_campaigns(status,lease_until);
    ALTER TABLE content_campaigns ADD COLUMN IF NOT EXISTS approved_credits INTEGER;
    ALTER TABLE content_campaigns ADD COLUMN IF NOT EXISTS approved_at TIMESTAMPTZ;
    UPDATE content_campaigns c SET approved_credits=c.estimated_credits,approved_at=c.created_at
      WHERE approved_at IS NULL AND EXISTS(SELECT 1 FROM content_campaign_batches b WHERE b.campaign_id=c.id)`);
}
export function buildCampaignJobs(deps:CampaignDeps) {
  const {query}=deps;
  let initialized:Promise<void>|null=null,running=false;
  const ready=()=>initialized ??= ensureCampaignTables(query).catch(e=>{initialized=null;throw e;});
  async function create(input:any,userId:string) {
    await ready();const spec=normalizeCampaign(input),estimate=deps.estimate(spec),id=randomUUID();
    await query('INSERT INTO content_campaigns(id,user_id,spec,total,estimated_credits) VALUES($1,$2,$3::jsonb,$4,$5)',[id,userId,JSON.stringify(spec),spec.total,estimate.credits]);
    return {id,spec,estimated_credits:estimate.credits,lines:estimate.lines,status:'quoted',url:`/campaign-studio?campaign=${id}`};
  }
  async function tick() {
    if(running)return;running=true;
    try {
      await ready();
      const token=randomUUID();
      const row=(await query(`WITH due AS(SELECT id FROM content_campaigns WHERE status IN ('queued','running')
        AND (lease_until IS NULL OR lease_until<NOW()) ORDER BY updated_at FOR UPDATE SKIP LOCKED LIMIT 1)
        UPDATE content_campaigns c SET status='running',lease_token=$1,lease_until=NOW()+INTERVAL '5 minutes',updated_at=NOW()
        FROM due WHERE c.id=due.id RETURNING c.*`,[token])).rows[0];
      if(!row)return;
      const heartbeat=setInterval(()=>void query("UPDATE content_campaigns SET lease_until=NOW()+INTERVAL '5 minutes' WHERE id=$1 AND lease_token=$2",[row.id,token]).catch(e=>logger.error({err:e},'campaign_lease_failed')),45000);
      try {
        const spec=row.spec as CampaignSpec,slots=campaignSlots(spec,row.cursor);
        let batch=(await query('SELECT * FROM content_campaign_batches WHERE campaign_id=$1 AND offset_index=$2',[row.id,row.cursor])).rows[0];
        if(!batch) {
          const id=randomUUID(),actionId=randomUUID();
          await query('INSERT INTO content_campaign_batches(id,campaign_id,offset_index,action_id) VALUES($1,$2,$3,$4) ON CONFLICT(campaign_id,offset_index) DO NOTHING',[id,row.id,row.cursor,actionId]);
          batch=(await query('SELECT * FROM content_campaign_batches WHERE campaign_id=$1 AND offset_index=$2',[row.id,row.cursor])).rows[0];
        }
        if(!batch.args) {
          const planned=await deps.plan(spec,slots,row.user_id);
          if(planned.length!==slots.length) throw new Error('Campaign planner returned an incomplete batch. Resume to retry this batch.');
          const args={posts:planned,timezone:spec.timezone,tone:spec.tone,media_mode:spec.media_mode,campaign_id:row.id};
          await query('UPDATE content_campaign_batches SET args=$2::jsonb WHERE id=$1',[batch.id,JSON.stringify(args)]);
          batch.args=args;
        }
        await query(`INSERT INTO chat_pending_actions(id,user_id,tool,args,credits,label,status) VALUES($1,$2,'create_posts_batch',$3::jsonb,0,$4,'running')
          ON CONFLICT(id) DO NOTHING`,[batch.action_id,row.user_id,JSON.stringify(batch.args),`${spec.name}: posts ${row.cursor+1}–${row.cursor+slots.length}`]);
        const prior=(await query('SELECT result FROM chat_pending_actions WHERE id=$1',[batch.action_id])).rows[0]?.result;
        await deps.run(batch.action_id,row.user_id,batch.args,prior);
        const result=(await query('SELECT result FROM chat_pending_actions WHERE id=$1',[batch.action_id])).rows[0]?.result;
        const done=result?.done===slots.length && !result?.failed && !result?.stopped;
        await query('UPDATE content_campaign_batches SET status=$2 WHERE id=$1',[batch.id,done?'done':'paused']);
        const credits=Number(result?.credits || 0);
        const failedItems=(result?.items || []).filter((item:any)=>item.status==='failed');
        const reason=result?.stopped || failedItems.find((item:any)=>item.error)?.error || 'Generation interrupted. Your completed work is saved.';
        const attention=`${failedItems.length || slots.length-result?.done || slots.length} posts unfinished. ${reason} ${credits} credits used in this batch.`;
        await query(`UPDATE content_campaigns SET cursor=CASE WHEN $3 THEN $4 ELSE cursor END,
          credits_used=(SELECT COALESCE(SUM((a.result->>'credits')::int),0) FROM content_campaign_batches b JOIN chat_pending_actions a ON a.id=b.action_id WHERE b.campaign_id=$1),
          status=CASE WHEN status IN ('paused','cancelled') THEN status WHEN NOT $3 THEN 'paused' WHEN $4>=total THEN 'completed' ELSE 'queued' END,
          last_error=$5,lease_until=NULL,lease_token=NULL,updated_at=NOW() WHERE id=$1 AND lease_token=$2`,
          [row.id,token,done,row.cursor+slots.length,done?null:attention]);
      } catch(error) {
        await query("UPDATE content_campaigns SET status=CASE WHEN status='cancelled' THEN status ELSE 'paused' END,last_error=$3,lease_until=NULL,lease_token=NULL,updated_at=NOW() WHERE id=$1 AND lease_token=$2",
          [row.id,token,error instanceof Error?error.message:'Campaign batch failed']);
        logger.error({err:error,campaignId:row.id},'campaign_batch_failed');
      } finally {clearInterval(heartbeat);}
    } finally {running=false;}
  }
  const router=express.Router();
  router.use((req,res,next)=>{const auth=deps.requireAuth(req,res);if(!auth)return;res.locals.campaignUser=auth.userId;next();});
  router.get('/',async(_req,res)=>{await ready();res.json({success:true,campaigns:(await query('SELECT * FROM content_campaigns WHERE user_id=$1 ORDER BY created_at DESC LIMIT 100',[res.locals.campaignUser])).rows});});
  router.post('/',async(req,res)=>{try{res.status(201).json({success:true,campaign:await create(req.body,res.locals.campaignUser)});}catch(e){res.status(400).json({success:false,error:e instanceof Error?e.message:'Invalid campaign'});}});
  router.get('/:id',async(req,res)=>{
    await ready();const campaign=(await query(`SELECT c.*,(SELECT COALESCE(SUM((a.result->>'done')::int),0)::int FROM content_campaign_batches b JOIN chat_pending_actions a ON a.id=b.action_id WHERE b.campaign_id=c.id) AS completed_posts FROM content_campaigns c WHERE c.id=$1 AND c.user_id=$2`,[req.params.id,res.locals.campaignUser])).rows[0];
    if(!campaign)return res.status(404).json({success:false,error:'Campaign not found'});
    const batches=(await query('SELECT b.*,a.result FROM content_campaign_batches b LEFT JOIN chat_pending_actions a ON a.id=b.action_id WHERE b.campaign_id=$1 ORDER BY offset_index DESC LIMIT 20',[campaign.id])).rows;
    return res.json({success:true,campaign,batches});
  });
  router.post('/:id/:operation',async(req,res)=>{
    const op=req.params.operation;if(!['start','pause','resume','cancel'].includes(op))return res.status(404).json({success:false,error:'Unknown campaign operation'});
    await ready();
    const existing=(await query('SELECT approved_at FROM content_campaigns WHERE id=$1 AND user_id=$2',[req.params.id,res.locals.campaignUser])).rows[0];
    if(['start','resume'].includes(op)&&req.body?.confirm!==true&&!existing?.approved_at)return res.status(400).json({success:false,error:'Confirm the estimated cost before starting'});
    const status=op==='pause'?'paused':op==='cancel'?'cancelled':'queued';
    const result=await query(`UPDATE content_campaigns SET status=$3,updated_at=NOW(),last_error=NULL,
      approved_credits=CASE WHEN $4 THEN estimated_credits ELSE approved_credits END,
      approved_at=CASE WHEN $4 THEN COALESCE(approved_at,NOW()) ELSE approved_at END WHERE id=$1 AND user_id=$2
      AND status NOT IN ('completed','cancelled') RETURNING id`,[req.params.id,res.locals.campaignUser,status,['start','resume'].includes(op)&&req.body?.confirm===true]);
    if(!result.rows.length)return res.status(409).json({success:false,error:'Campaign is missing or already finished'});
    res.status(202).json({success:true,status});
    if(status==='queued')void tick().catch(e=>logger.error({err:e},'campaign_worker_failed'));
  });
  return {router,create,tick};
}
