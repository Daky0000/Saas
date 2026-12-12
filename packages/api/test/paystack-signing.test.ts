import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { verifyPaystackSigningHeader,verifyPaystackSignature } from '../src/server/paystackService.ts';

test('timestamped Paystack signatures validate raw bytes, rotation, and replay window',()=>{
  const raw=Buffer.from('{"amount":1.50,"event":"charge.success"}'),secret='whsec_fixture',timestamp='1797076800';
  const sign=(body:Buffer)=>createHmac('sha512',secret).update(timestamp+'.').update(body).digest('hex');
  const header=`t=${timestamp},v1=whk_old:${'a'.repeat(128)},v1=whk_new:${sign(raw)}`;
  const now=Number(timestamp)*1000;
  assert.equal(verifyPaystackSigningHeader(raw,header,secret,now),true);
  assert.equal(verifyPaystackSigningHeader(raw,header,secret,now+301000),false);
  assert.equal(verifyPaystackSigningHeader(raw,header,secret,now-301000),false);
  assert.equal(verifyPaystackSigningHeader(Buffer.from(JSON.stringify(JSON.parse(raw.toString()))),header,secret,now),false);
  assert.equal(verifyPaystackSigningHeader(raw,header,'whsec_wrong',now),false);
  assert.equal(verifyPaystackSigningHeader(raw,`${header},t=${timestamp}`,secret,now),false);
  assert.equal(verifyPaystackSigningHeader(raw,`t=${timestamp},v1=whk_bad:xyz`,secret,now),false);
  assert.equal(verifyPaystackSignature(raw,createHmac('sha512','sk_test_fixture').update(raw).digest('hex'),'sk_test_fixture'),true);
});
