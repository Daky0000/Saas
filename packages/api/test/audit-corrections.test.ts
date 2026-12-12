import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import request from 'supertest';
import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';

process.env.NODE_ENV='test';
process.env.JWT_SECRET||='x'.repeat(32);
process.env.INTEGRATIONS_ENCRYPTION_KEY||='y'.repeat(32);
process.env.WORDPRESS_ENCRYPTION_KEY||='z'.repeat(32);
const { creditAllowance, account } = await import('../src/server/creditAccounting.ts');
const { registerHubtelRoutes } = await import('../src/server/hubtelRoutes.ts');
const { buildSalesEngine } = await import('../src/server/sales/salesEngine.ts');
const { resolvePaystackConfig, checkoutCurrencyReady } = await import('../src/server/paystackService.ts');
const { publishWithinQuota } = await import('../src/server/publishingQuota.ts');
const { runMonitoredWorker, workerHealth } = await import('../src/server/workerHealth.ts');
const { reserveAICredits, submitAIReservation, settleAIReservation, failAIReservation } = await import('../src/server/aiCreditReservations.ts');
const { applyRefund } = await import('../src/server/creditRefunds.ts');
const { runScheduledAgentJobs } = await import('../src/server/scheduledAgentJobs.ts');

test('retired Hubtel checkout, forged callbacks and foreign lookup never touch payment records', async () => {
  let writes=0;
  const app=express();app.use(express.json());
  app.use(registerHubtelRoutes({ requireAuth:()=>({userId:'attacker'}),requireAdmin:async()=>null,hasDatabase:()=>true,
    dbQuery:async()=>{writes++;throw new Error('Must not access payment records');},getPlatformConfig:async()=>({}) }));
  assert.equal((await request(app).post('/payments/hubtel/initiate').send({amount:-1})).status,410);
  assert.equal((await request(app).post('/payments/hubtel/callback').send({clientReference:'foreign',status:'successful'})).status,410);
  assert.equal((await request(app).get('/payments/hubtel/verify/foreign')).status,410);
  assert.equal(writes,0);
});

test('monthly credit allowances honor configured values, including zero, and legacy Growth/Scale names', async () => {
  for(const [row, expected] of [
    [{name:'growth (monthly)'},2000],[{name:'scale (yearly)'},6000],
    [{name:'growth',credits_per_month:3200},3200],[{name:'agency',credits_per_month:0},0],
  ] as const) {
    assert.equal(await creditAllowance({query:async()=>({rows:[row]})} as any,'u'),expected);
  }
});

test('unknown sales providers cannot silently execute a simulated call', async () => {
  const engine=buildSalesEngine({pool:{} as any,getPlatformConfig:async()=>({})});
  await assert.rejects(engine.getProviderByName('vap1'),/Unsupported call provider/);
  assert.equal((await engine.getProviderByName('simulator')).id,'simulator');
});

test('live non-USD checkout requires an explicit conversion rate', () => {
  const saved={mode:'live',liveSecretKey:'sk_live_fixture',currency:'GHS'};
  assert.equal(checkoutCurrencyReady(resolvePaystackConfig(saved)!,saved),false);
  assert.equal(resolvePaystackConfig({mode:'live',liveSecretKey:'sk_live_fixture',currency:'USD'})?.fxRate,1);
});

test('quota failure prevents a provider call and rolls back capacity admission', async () => {
  let providerCalls=0;const sql:string[]=[];
  const client={query:async(query:string)=>{sql.push(query);if(query.includes('SELECT id FROM users'))return {rows:[{id:'u'}]};throw new Error('Database interrupted');},release:()=>{}};
  const result=await publishWithinQuota({connect:async()=>client} as any,'u','p','facebook',async()=>{providerCalls++;return {status:'published'};});
  assert.equal(result.status,'failed');assert.equal(providerCalls,0);
  assert.ok(sql.includes('ROLLBACK'));
});

test('worker monitoring prevents overlapping ticks and exposes failures', async () => {
  const name=randomUUID();let calls=0;let finish!:()=>void;
  const first=runMonitoredWorker(name,async()=>{calls++;await new Promise<void>(resolve=>{finish=resolve;});});
  await runMonitoredWorker(name,async()=>{calls++;});
  assert.equal(calls,1);finish();await first;
  await runMonitoredWorker(name,async()=>{throw new Error('Provider down');});
  assert.equal(workerHealth()[name].lastError,'Provider down');assert.equal(workerHealth()[name].running,false);
});

test('a refunded older plan cannot revoke a newer paid subscription', async () => {
  const queries:string[]=[];
  const client={release:()=>{},query:async(sql:string)=>{
    queries.push(sql);
    if(sql.includes('SELECT * FROM paystack_orders'))return {rows:[{reference:'old',user_id:'u',mode:'live',kind:'plan',fulfilled_at:new Date(),status:'successful'}]};
    if(sql.includes('SELECT * FROM subscriptions'))return {rows:[{payment_reference:'new',plan_id:'new-plan'}]};
    return {rows:[]};
  }};
  await applyRefund({connect:async()=>client} as any,'old','live','processed','refund-1',true);
  assert.ok(queries.some(sql=>sql.includes('INSERT INTO credit_incidents')),'a historical entitlement requires review');
  assert.ok(!queries.some(sql=>sql.startsWith('UPDATE subscriptions')),'the newer subscription is preserved');
  assert.ok(queries.some(sql=>sql.startsWith('UPDATE billing_invoices')),'the invoice still records the verified refund');
  assert.ok(queries.includes('COMMIT'));
});

test('a verified refund revokes only its current plan and repeated processed refunds do not revoke twice', async () => {
  const queries:string[]=[];
  const client={release:()=>{},query:async(sql:string)=>{
    queries.push(sql);
    if(sql.includes('SELECT * FROM paystack_orders'))return {rows:[{reference:'current',user_id:'u',mode:'live',kind:'plan',fulfilled_at:new Date(),status:'successful'}]};
    if(sql.includes('SELECT * FROM subscriptions'))return {rows:[{payment_reference:'current',plan_id:'p'}]};
    if(sql.includes('FROM user_credits'))return {rows:[{credits:100,purchased_credits:0,reserved_credits:0,reset_due:false}]};
    return {rows:[]};
  }};
  await applyRefund({connect:async()=>client} as any,'current','live','processed','refund-1',true);
  assert.ok(queries.some(sql=>sql.startsWith("UPDATE subscriptions SET status='canceled'")));
  assert.ok(!queries.some(sql=>sql.includes('FROM credit_lots')),'plan refunds do not use credit-pack lots');
  queries.length=0;
  const original=client.query;
  client.query=async(sql:string)=>sql.includes('SELECT * FROM credit_refunds') ? {rows:[{status:'processed'}]} : original(sql);
  await applyRefund({connect:async()=>client} as any,'current','live','processed','refund-1',true);
  assert.ok(!queries.some(sql=>sql.startsWith('UPDATE subscriptions')));
});

test('scheduled agent failures remain visible without fabricating a completed run', async () => {
  const queries:string[]=[];let claimed=false;
  const pool={query:async(sql:string)=>{
    queries.push(sql);
    if(sql.includes('RETURNING e.*')&&!claimed){claimed=true;return {rows:[{id:'job',user_id:'u',agent_key:'nova'}]};}
    return {rows:[]};
  }};
  await runScheduledAgentJobs(pool as any,async()=>{throw new Error('Provider unavailable');});
  assert.ok(queries.some(sql=>sql.includes("SET status='failed'")));
  assert.ok(!queries.some(sql=>sql.includes("SET status='completed'")));
});

test('PostgreSQL corrections: atomic credit holds, settlement, release, and upgrade allowances', {skip:!process.env.TEST_DATABASE_URL}, async () => {
  const pool=new Pool({connectionString:process.env.TEST_DATABASE_URL});
  try {
    await (await import('../src/db-migrations.ts')).runDatabaseMigrations(pool);
    await (await import('../src/payment-migrations.ts')).runPaymentMigrations(pool);
    const id=randomUUID();
    await pool.query("INSERT INTO users(id,email,password_hash,role,status) VALUES($1,$2,'fixture','user','active')",[id,`${id}@example.com`]);
    await account(pool,id,100);
    const results=await Promise.allSettled([reserveAICredits(pool,id,60,'test'),reserveAICredits(pool,id,60,'test')]);
    assert.equal(results.filter(r=>r.status==='fulfilled').length,1,'only one concurrent request can reserve sixty credits');
    const hold=(results.find(r=>r.status==='fulfilled') as PromiseFulfilledResult<string>).value;
    await submitAIReservation(pool,hold);
    await settleAIReservation(pool,hold,20);
    await settleAIReservation(pool,hold,20);
    assert.equal((await account(pool,id,100)).credits,80,'settlement debits exactly once');
    const second=await reserveAICredits(pool,id,50,'test');await submitAIReservation(pool,second);
    await failAIReservation(pool,second,new Error('Timeout'));
    assert.equal((await account(pool,id,100)).credits,30,'ambiguous outcomes keep their hold');
    await failAIReservation(pool,second,new Error('Confirmed no output'),true);
    assert.equal((await account(pool,id,100)).credits,80);
    const planId=randomUUID();
    await pool.query("INSERT INTO pricing_plans(id,name,description,price,billing_period,features,is_active,credits_per_month) VALUES($1,'Growth','fixture',49,'monthly','{}',true,2000)",[planId]);
    const { reconcilePlanAllowance,transaction }=await import('../src/server/creditAccounting.ts');
    await transaction(pool,async c=>{
      await c.query("INSERT INTO subscriptions(id,user_id,plan_id,status,current_period_start,current_period_end) VALUES($1,$2,$3,'active',NOW(),NOW()+INTERVAL '1 month')",[randomUUID(),id,planId]);
      await reconcilePlanAllowance(c,id,100);
    });
    assert.equal((await account(pool,id,2000)).credits,1980,'upgrades preserve existing usage and add the allowance difference');
  } finally {await pool.end();}
});
