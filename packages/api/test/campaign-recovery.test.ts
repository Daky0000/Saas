import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { editPreference, listPreferences } from '../src/server/preferenceMemory.ts';
import { runGenerationStep } from '../src/server/generationSteps.ts';
import { account } from '../src/server/creditAccounting.ts';
import { buildCampaignJobs } from '../src/server/campaignJobs.ts';

test('preference editing enforces ownership and keeps explicit image/video scopes',async()=>{
  const queries:Array<{sql:string;params?:unknown[]}>=[];
  const query=async(sql:string,params?:unknown[])=>{queries.push({sql,params});return {rows:[]};};
  assert.equal(await editPreference(query,'owner','foreign',{note:'Use a calm voice',scope:'text'}),null);
  const edit=queries.find(q=>q.sql.includes('UPDATE user_preference_memory SET note'))!;
  assert.ok(edit.sql.includes('WHERE user_id=$1 AND id=$2'));
  assert.deepEqual(edit.params,['owner','foreign','Use a calm voice','text']);
  await assert.rejects(editPreference(query,'owner','id',{note:' '}),/1–600/);
  await listPreferences(query,'owner',300,'image');
  assert.ok(queries.some(q=>q.sql.includes("scope IN ('all',$3)") && q.params?.[2]==='image'));
});

test('PostgreSQL generation recovery: reserve before work, reuse confirmed results, never replay uncertain work', {skip:!process.env.TEST_DATABASE_URL},async()=>{
  const pool=new Pool({connectionString:process.env.TEST_DATABASE_URL});
  try {
    await (await import('../src/db-migrations.ts')).runDatabaseMigrations(pool);
    await (await import('../src/payment-migrations.ts')).runPaymentMigrations(pool);
    const userId=randomUUID();
    await pool.query("INSERT INTO users(id,email,password_hash,role,status) VALUES($1,$2,'fixture','user','active')",[userId,`${userId}@example.com`]);
    await account(pool,userId,100);
    let calls=0;
    const id=randomUUID(),input={id,userId,maximum:60,reason:'test_generation',meta:{idempotency_key:id}};
    const generate=async()=>{calls++;assert.equal((await account(pool,userId,100)).credits,40);return {value:{url:'https://example.com/generated.png'},cost:20};};
    const outcomes=await Promise.allSettled([runGenerationStep(pool,input,generate),runGenerationStep(pool,input,generate)]);
    assert.ok(outcomes.some(result=>result.status==='fulfilled'));
    assert.equal(calls,1);
    assert.deepEqual(await runGenerationStep(pool,input,generate),{url:'https://example.com/generated.png'});
    assert.equal(calls,1);assert.equal((await account(pool,userId,100)).credits,80);
    const uncertain={...input,id:randomUUID(),maximum:30};
    await assert.rejects(runGenerationStep(pool,uncertain,async()=>{throw new Error('Provider timeout');}),/Provider timeout/);
    await assert.rejects(runGenerationStep(pool,uncertain,generate),/uncertain outcome/);
    assert.equal(calls,1);assert.equal((await account(pool,userId,100)).credits,50);
  } finally {await pool.end();}
});

test('PostgreSQL campaigns checkpoint exact batches and preserve a pause during generation', {skip:!process.env.TEST_DATABASE_URL},async()=>{
  const pool=new Pool({connectionString:process.env.TEST_DATABASE_URL});
  try {
    await (await import('../src/db-migrations.ts')).runDatabaseMigrations(pool);
    await (await import('../src/payment-migrations.ts')).runPaymentMigrations(pool);
    const userId=randomUUID();
    await pool.query("INSERT INTO users(id,email,password_hash,role,status) VALUES($1,$2,'fixture','user','active')",[userId,`${userId}@example.com`]);
    let campaignId='';let calls=0;
    const jobs=buildCampaignJobs({query:(sql,params)=>pool.query(sql,params),requireAuth:()=>({userId}),estimate:spec=>({credits:spec.total*2,lines:[]}),
      plan:async(_spec,slots)=>slots,
      run:async(id,owner,args)=>{
        assert.equal(owner,userId);assert.equal(args.posts.length,12);calls++;
        await pool.query("UPDATE content_campaigns SET status='paused' WHERE id=$1",[campaignId]);
        await pool.query('UPDATE chat_pending_actions SET result=$2::jsonb WHERE id=$1',[id,JSON.stringify({kind:'batch',done:12,failed:0,credits:24,items:[],finished:true})]);
      }});
    const created=await jobs.create({brief:'Sell skincare to returning customers using verified brand details',days:30,posts_per_day:12,platforms:['instagram'],formats:['text']},userId);
    campaignId=created.id;
    await pool.query("UPDATE content_campaigns SET status='queued' WHERE id=$1",[campaignId]);
    await Promise.all([jobs.tick(),jobs.tick()]);
    const row=(await pool.query('SELECT * FROM content_campaigns WHERE id=$1',[campaignId])).rows[0];
    assert.equal(row.cursor,12);assert.equal(row.status,'paused');assert.equal(row.credits_used,24);assert.equal(row.lease_token,null);
    await jobs.tick();assert.equal(calls,1);
  } finally {await pool.end();}
});
