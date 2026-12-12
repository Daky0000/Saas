import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import request from 'supertest';
import { normalizeCampaign, campaignSlots } from '../src/server/campaignPlanning.ts';
import { buildCampaignJobs } from '../src/server/campaignJobs.ts';
import { requestedCount } from '../src/server/contentIntelligence.ts';

const now = new Date('2026-12-12T10:00:00Z');
const base = { brief: 'Sell our Ghanaian skincare products to returning customers', days: 30, posts_per_day: 12, platforms: ['instagram'], timezone: 'Africa/Accra', start_date: '2026-12-13' };
test('30-day campaigns preserve more than ten same-platform posts each day across batch boundaries', () => {
  for (const perDay of [11, 12, 24, 240]) {
    const spec = normalizeCampaign({ ...base, posts_per_day: perDay }, now);
    const slots = Array.from({ length: Math.ceil(spec.total / 12) }, (_, batch) => campaignSlots(spec, batch * 12)).flat();
    assert.equal(slots.length, perDay * 30);
    assert.equal(new Set(slots.map(slot => slot.index)).size, slots.length);
    for (let day = 1; day <= 30; day++) {
      const daily = slots.filter(slot => slot.day === day);
      assert.equal(daily.length, perDay);
      assert.equal(new Set(daily.map(slot => slot.scheduled_at)).size, perDay);
      assert.ok(daily.every(slot => slot.platform === 'instagram' && slot.as_draft));
      assert.equal(new Set(daily.map(slot => slot.scheduled_at.slice(0, 10))).size, 1);
    }
  }
});
test('per-platform daily counts multiply exactly and keep platform-native formats', () => {
  const spec = normalizeCampaign({ ...base, per_platform: true, platforms: ['instagram', 'youtube', 'linkedin'], formats: ['reel', 'carousel', 'text'] }, now);
  const slots = campaignSlots(spec, 0, spec.total);
  assert.equal(slots.length, 1080);
  for (let day = 1; day <= 30; day++) for (const platform of spec.platforms)
    assert.equal(slots.filter(slot => slot.day === day && slot.platform === platform).length, 12);
  assert.equal(campaignSlots(spec, spec.total).length, 0);
});
test('explicit totals are not truncated and uneven daily allocation preserves every post', () => {
  const spec = normalizeCampaign({ ...base, total_posts: 367 }, now);
  const slots = campaignSlots(spec, 0, 10000);
  assert.equal(slots.length, 367);
  assert.equal(slots.at(-1)?.day, 30);
  assert.equal(requestedCount('Create 12 posts per day for 30 days'), 360);
});
test('timezone scheduling keeps each day local across daylight-saving transitions', () => {
  const spec = normalizeCampaign({ ...base, timezone: 'America/New_York', start_date: '2027-03-01' }, now);
  const slots = campaignSlots(spec, 0, spec.total);
  const localDate = (iso: string) => new Intl.DateTimeFormat('en-CA', { timeZone: spec.timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso));
  for (let day = 1; day <= 30; day++) {
    const daily = slots.filter(slot => slot.day === day);
    assert.equal(new Set(daily.map(slot => localDate(slot.scheduled_at))).size, 1);
  }
  assert.equal(slots[0].scheduled_at.slice(11, 16), '13:00');
  assert.equal(slots.at(-12)?.scheduled_at.slice(11, 16), '12:00');
});
test('invalid dates, excessive totals, empty platforms, and fractional daily counts reject', () => {
  for (const input of [{ start_date: '2027-02-30' }, { start_date: '2026-12-01' }, { total_posts: 10001 }, { platforms: [] }, { posts_per_day: 2.5 }, { days: 91 }])
    assert.throws(() => normalizeCampaign({ ...base, ...input }, now));
});
test('campaign routes require explicit spending confirmation and owner filtering', async () => {
  const statements: Array<{ sql: string; params?: any[] }> = [];
  let runs = 0;
  const jobs = buildCampaignJobs({
    query: async (sql, params) => { statements.push({ sql, params }); return { rows: [] }; },
    requireAuth: () => ({ userId: 'owner' }), estimate: () => ({ credits: 3600, lines: [] }),
    plan: async () => [], run: async () => { runs++; },
  });
  const app = express(); app.use(express.json()); app.use(jobs.router);
  assert.equal((await request(app).post('/foreign/start').send({})).status, 400);
  assert.equal(runs, 0);
  assert.equal((await request(app).get('/foreign')).status, 404);
  assert.ok(statements.some(row => row.sql.includes('id=$1 AND user_id=$2') && row.params?.[1] === 'owner'));
  assert.equal((await request(app).post('/foreign/resume').send({ confirm: true })).status, 409);
  assert.equal(runs, 0);
});
