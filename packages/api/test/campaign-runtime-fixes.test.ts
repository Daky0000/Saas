import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import express from 'express';
import request from 'supertest';
import { generationFailure,ProviderGenerationError } from '../src/server/providerGenerationError.ts';
import { runGenerationStep } from '../src/server/generationSteps.ts';
import { account } from '../src/server/creditAccounting.ts';
import { failAIReservation } from '../src/server/aiCreditReservations.ts';
import { buildCampaignJobs } from '../src/server/campaignJobs.ts';
import { contentKind,matchesContent,postMedia,plainPostText } from '../../web/src/utils/postPresentation.ts';

test('provider rejection releases safely, while timeouts and accepted tasks stay uncertain',()=>{
  assert.equal(generationFailure({error:'HTTP 403: Tool permission blocked',taskId:null}).definitive,true);
  assert.match(generationFailure({error:'HTTP 403: Tool permission blocked'}).message,/permissions/);
  assert.equal(generationFailure({error:'HTTP 408: Timeout'}).definitive,false);
  assert.equal(generationFailure({error:'HTTP 403: Not authorized to read task',taskId:'accepted-task'}).definitive,false);
  assert.equal(generationFailure({error:'Connection reset'}).definitive,false);
});
test('missing media keeps its declared format and WordPress articles remain separate',()=>{
  const base:any={id:'post',source:'chat',social_platform:'instagram',content:'Caption saved',featured_image:''};
  assert.equal(contentKind({...base,post_format:'reel'}),'videos');
  assert.equal(contentKind({...base,post_format:'carousel'}),'carousels');
  assert.equal(contentKind({...base,post_format:'single_image'}),'images');
  assert.equal(contentKind({...base,post_format:'text'}),'text');
  assert.equal(matchesContent({...base,post_format:'reel'},'wordpress'),false);
  assert.equal(contentKind({...base,social_platform:null,source:'wordpress'}),'wordpress');
  assert.equal(postMedia({...base,media_assets:'[{"url":"https://example.com/a.png","type":"image"}]'}).length,1);
  assert.equal(plainPostText('<p>Hello</p><p>There</p>').includes('\n'),true);
});
test('resume uses saved campaign approval without asking for another spending confirmation',async()=>{
  let queued=false;
  const query=async(sql:string,params?:any[])=>{
    if(sql.startsWith('SELECT approved_at'))return {rows:[{approved_at:'2026-12-12'}]};
    if(sql.includes('SET status=$3')){queued=params?.[2]==='queued';return {rows:[{id:'campaign'}]};}
    return {rows:[]};
  };
  const jobs=buildCampaignJobs({query,requireAuth:()=>({userId:'owner'}),estimate:()=>({credits:100,lines:[]}),plan:async()=>[],run:async()=>{}});
  const app=express();app.use(express.json());app.use(jobs.router);
  const response=await request(app).post('/campaign/resume').send({});
  assert.equal(response.status,202);assert.equal(queued,true);
});
test('PostgreSQL: rejected generation and a reconciled hold can resume without double charging', {skip:!process.env.TEST_DATABASE_URL},async()=>{
  const pool=new Pool({connectionString:process.env.TEST_DATABASE_URL});
  try {
    await (await import('../src/db-migrations.ts')).runDatabaseMigrations(pool);
    await (await import('../src/payment-migrations.ts')).runPaymentMigrations(pool);
    const userId=randomUUID();await pool.query("INSERT INTO users(id,email,password_hash) VALUES($1,$2,'fixture')",[userId,`${userId}@example.com`]);
    await account(pool,userId,100);
    const input={id:randomUUID(),userId,maximum:19,reason:'chat_post_image',meta:{}};
    await assert.rejects(runGenerationStep(pool,input,async()=>{throw new ProviderGenerationError('HTTP 403: Tool permission blocked',true,403);}),/403/);
    assert.equal((await account(pool,userId,100)).reservedCredits,0);
    assert.deepEqual(await runGenerationStep(pool,input,async()=>({value:{url:'https://example.com/image.png'},cost:10})),{url:'https://example.com/image.png'});
    assert.equal((await account(pool,userId,100)).credits,90);
    const interrupted={...input,id:randomUUID()};
    await assert.rejects(runGenerationStep(pool,interrupted,async()=>{throw new Error('Uncertain transport');}));
    const row=(await pool.query('SELECT reservation_id FROM ai_generation_steps WHERE id=$1',[interrupted.id])).rows[0];
    await failAIReservation(pool,row.reservation_id,new Error('Confirmed no delivery'),true);
    await runGenerationStep(pool,interrupted,async()=>({value:{url:'https://example.com/recovered.png'},cost:10}));
    assert.equal((await account(pool,userId,100)).credits,80);
  } finally {await pool.end();}
});
test('PostgreSQL: admin grants are visible in generation wallet during payment test mode', {skip:!process.env.TEST_DATABASE_URL},async()=>{
  const pool=new Pool({connectionString:process.env.TEST_DATABASE_URL});
  try {
    await (await import('../src/db-migrations.ts')).runDatabaseMigrations(pool);
    await (await import('../src/payment-migrations.ts')).runPaymentMigrations(pool);
    const userId=randomUUID();await pool.query("INSERT INTO users(id,email,password_hash,role) VALUES($1,$2,'fixture','admin')",[userId,`${userId}@example.com`]);
    const {registerCreditsRoutes}=await import('../src/server/creditsRoutes.ts');
    const auth=()=>({userId,role:'admin'});
    const app=express();app.use(express.json());app.use(registerCreditsRoutes({pool,requireAuth:auth,requireAdmin:async()=>auth(),hasDatabase:()=>true,getPlatformConfig:async()=>({mode:'test'})}));
    assert.equal((await request(app).post('/credits/admin/grant').send({user_id:userId,amount:4000000})).status,200);
    assert.equal((await request(app).post('/credits/admin/grant').send({user_id:userId,amount:10000})).status,200);
    const balance=(await request(app).get('/credits/balance')).body;
    assert.equal(balance.mode,'live');assert.ok(balance.credits>=4010000);
    assert.equal((await request(app).get('/credits/balance?mode=test')).body.credits,0);
    assert.equal((await request(app).get('/credits/history')).body.items.filter((event:any)=>event.reason==='admin_grant').length,2);
  } finally {await pool.end();}
});
