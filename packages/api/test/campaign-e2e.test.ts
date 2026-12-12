import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import express from 'express';
import axios from 'axios';
import request from 'supertest';

const enabled=Boolean(process.env.TEST_DATABASE_URL)&&process.env.DATABASE_URL===process.env.TEST_DATABASE_URL;
process.env.NODE_ENV='test';
process.env.JWT_SECRET||='x'.repeat(32);
process.env.INTEGRATIONS_ENCRYPTION_KEY||='y'.repeat(32);
process.env.WORDPRESS_ENCRYPTION_KEY||='z'.repeat(32);

test('campaign E2E: exact daily batches, invalid-copy recovery, no duplicate drafts or charges', {skip:!enabled,timeout:120000},async()=>{
  const {pool,setDbReady}=await import('../src/db.ts');setDbReady(true);
  await (await import('../src/db-migrations.ts')).runDatabaseMigrations(pool);
  await (await import('../src/payment-migrations.ts')).runPaymentMigrations(pool);
  const helpers=await import('../src/ai-helpers.ts');
  const nvidia=await import('../src/server/nvidiaModels.ts');
  const {registerAIChatRoutes}=await import('../src/server/aiChatRoutes.ts');
  const {socialCopyCredits}=await import('../src/server/socialFormats.ts');
  const ci=await import('../src/server/contentIntelligence.ts');
  const priorKey=process.env.NVIDIA_API_KEY;process.env.NVIDIA_API_KEY='nvapi-test';nvidia.invalidateNvidiaConfig();
  const userId=randomUUID();
  await pool.query("INSERT INTO users(id,email,password_hash) VALUES($1,$2,'fixture')",[userId,`${userId}@example.com`]);
  await helpers.ensureCreditAccount(userId);await helpers.grantCredits(userId,5000,'test_grant');
  await pool.query("INSERT INTO user_memories(user_id,category,title,content) VALUES($1,'business','Company','A Ghanaian skincare brand. Refill service available in Accra. Use only verified facts.')",[userId]);
  let writes=0,rejected=false;
  const realFetch=globalThis.fetch;
  const realPost=axios.post,realGet=axios.get;
  let previousMagnific:any=null,changedMagnific=false;
  globalThis.fetch=(async(url:any,init:any)=>{
    if(!String(url).includes('/chat/completions'))throw new Error(`Unexpected external request in campaign test: ${new URL(String(url)).hostname}`);
    const body=JSON.parse(init.body),system=String(body.messages[0]?.content || ''),prompt=String(body.messages.at(-1)?.content || '');
    let content='';
    if(system.startsWith(ci.PLANNER_SYSTEM)) {
      const range=prompt.match(/Plan posts (\d+)–(\d+) of (\d+)/);const from=Number(range?.[1] || 1),to=Number(range?.[2] || 12);
      content=JSON.stringify({posts:Array.from({length:to-from+1},(_,i)=>({platform:'facebook',format:'text',day:i+1,topic:`Accra refill service angle ${from+i}`,hook:'Bring your bottle for a refill'}))});
    }else if(!rejected && /Post 7 of 12 in a series/.test(prompt)){rejected=true;content='{}';}
    else {writes++;content=JSON.stringify({title:`Refill ${writes}`,caption:`Bring your bottle for an Accra refill. Ask us about the service. Detail ${writes}.`,hashtags:[]});}
    return new Response(JSON.stringify({choices:[{message:{content},finish_reason:'stop'}],usage:{prompt_tokens:10,completion_tokens:10}}),{status:200,headers:{'content-type':'application/json'}});
  }) as typeof fetch;
  try {
    const app=express();app.use(express.json());
    app.use('/api',registerAIChatRoutes({requireAuth:()=>({userId,role:'user'}),getAIConfig:async()=>({model:'claude-haiku-4-5',provider:'anthropic',encryptedKey:null,googleEncryptedKey:null,systemPrompt:null,nvidiaReady:true}),resolveActiveKey:()=>'',callAINonStreaming:helpers.callAINonStreaming,GEMINI_MODELS:[],pool:pool as any,dbQuery:(sql:string,params?:unknown[])=>pool.query(sql,params as any[]) as any,createNotification:async()=>undefined,checkTaskActions:async()=>[],getUserConnectedAccounts:async()=>[],AGENT_DEFS:{}}));
    const quote=await request(app).post('/api/ai/campaigns').send({name:'Refill launch',brief:'Promote the verified Accra refill service with distinct practical tips',days:2,posts_per_day:12,platforms:['facebook'],formats:['text'],timezone:'Africa/Accra'});
    assert.equal(quote.status,201,JSON.stringify(quote.body));assert.equal(quote.body.campaign.spec.total,24);
    const id=quote.body.campaign.id;
    assert.equal((await request(app).post(`/api/ai/campaigns/${id}/start`).send({})).status,400);
    const waitFor=async(predicate:(row:any)=>boolean,campaignId=id)=>{
      for(let i=0;i<200;i++) {
        const row=(await request(app).get(`/api/ai/campaigns/${campaignId}`)).body.campaign;
        if(predicate(row))return row;
        await new Promise(resolve=>setTimeout(resolve,100));
      }
      throw new Error('Campaign did not reach expected checkpoint');
    };
    assert.equal((await request(app).post(`/api/ai/campaigns/${id}/start`).send({confirm:true})).status,202);
    await waitFor(row=>row.status==='paused');
    let count=(await pool.query('SELECT COUNT(*)::int AS n FROM blog_posts WHERE user_id=$1',[userId])).rows[0].n;
    assert.equal(count,11,'empty model output is neither saved nor charged');
    assert.equal((await request(app).post(`/api/ai/campaigns/${id}/resume`).send({confirm:true})).status,202);
    await waitFor(row=>row.cursor===12 && row.status==='queued');
    assert.equal((await request(app).post(`/api/ai/campaigns/${id}/resume`).send({confirm:true})).status,202);
    const completed=await waitFor(row=>row.status==='completed');
    const posts=(await pool.query('SELECT id,status,post_format FROM blog_posts WHERE user_id=$1',[userId])).rows;
    assert.equal(posts.length,24);assert.equal(new Set(posts.map(post=>post.id)).size,24);
    assert.ok(posts.every(post=>post.status==='draft' && post.post_format==='text'));
    assert.equal(completed.credits_used,24*socialCopyCredits());
    const events=(await pool.query("SELECT COUNT(*)::int AS n FROM credit_events WHERE user_id=$1 AND reason='chat_post_copy'",[userId])).rows[0].n;
    assert.equal(events,24);

    // A forbidden media submission must release its hold and resume after configuration changes.
    previousMagnific=(await pool.query("SELECT config,enabled FROM platform_configs WHERE platform='magnific'")).rows[0];
    await pool.query("INSERT INTO platform_configs(platform,config,enabled) VALUES('magnific',$1::jsonb,true) ON CONFLICT(platform) DO UPDATE SET config=EXCLUDED.config,enabled=true",[JSON.stringify({apiKey:'fixture-key'})]);
    changedMagnific=true;
    let blocked=true,submissions=0;
    (axios as any).post=async(url:string,...args:any[])=>{
      if(String(url).includes('/v1/ai/')){submissions++;return blocked?{status:403,data:{message:'Tool permission blocked'}}:{status:202,data:{data:{task_id:randomUUID()}}};}
      return (realPost as any)(url,...args);
    };
    (axios as any).get=async(url:string,...args:any[])=>{
      if(String(url).includes('/v1/ai/'))return {status:200,data:{data:{status:'COMPLETED',generated:['https://example.test/generated.png']}}};
      return (realGet as any)(url,...args);
    };
    const imageQuote=await request(app).post('/api/ai/campaigns').send({name:'Image recovery',brief:'Explain the verified refill service with image posts',days:1,posts_per_day:2,platforms:['facebook'],formats:['single_image']});
    assert.equal(imageQuote.status,201);
    const imageId=imageQuote.body.campaign.id;
    await request(app).post(`/api/ai/campaigns/${imageId}/start`).send({confirm:true});
    const paused=await waitFor(row=>row.status==='paused',imageId);
    assert.match(paused.last_error,/403/);
    assert.ok(paused.approved_at);
    assert.equal((await helpers.ensureCreditAccount(userId)).reservedCredits,0);
    assert.equal(submissions,2,'a permission rejection never triggers model fallback requests');
    blocked=false;
    assert.equal((await request(app).post(`/api/ai/campaigns/${imageId}/resume`).send({})).status,202);
    const recovered=await waitFor(row=>row.status==='completed',imageId);
    assert.equal(recovered.completed_posts,2);
    assert.equal(submissions,4);
    const images=(await pool.query("SELECT * FROM blog_posts WHERE user_id=$1 AND post_format='single_image'",[userId])).rows;
    assert.equal(images.length,2,'recovery preserves existing drafts');
    assert.ok(images.every(post=>post.featured_image && post.media_assets.length===1));
    assert.equal((await pool.query("SELECT COUNT(*)::int AS n FROM credit_events WHERE user_id=$1 AND reason='chat_post_copy'",[userId])).rows[0].n,26,'copy is not charged again during media recovery');

  } finally {
    globalThis.fetch=realFetch;
    axios.post=realPost;axios.get=realGet;
    if(changedMagnific){if(previousMagnific)await pool.query("UPDATE platform_configs SET config=$1::jsonb,enabled=$2 WHERE platform='magnific'",[JSON.stringify(previousMagnific.config),previousMagnific.enabled]);else await pool.query("DELETE FROM platform_configs WHERE platform='magnific'");}
    if(priorKey===undefined)delete process.env.NVIDIA_API_KEY;else process.env.NVIDIA_API_KEY=priorKey;
    nvidia.invalidateNvidiaConfig();
    await pool.end();
  }
});
