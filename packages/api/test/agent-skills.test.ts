import test from 'node:test';
import assert from 'node:assert/strict';

// One assistant, many skills: every specialist can be picked for a plan, a
// skill that builds on another waits for it, and each step is graded by what
// it asks for. All pure — no database, no model.

const skills = await import('../src/server/agentTeam/skills.ts');

type Def = { name: string; role: string; icon: string; color: string; memoryKeywords: string[] };
const def = (name: string, role: string, memoryKeywords: string[] = []): Def => ({ name, role, icon: '*', color: '#000000', memoryKeywords });
const DEFS: Record<string, Def> = {
  daky: def('Daky', 'Content Writer'),
  nova: def('Nova', 'Creative Director', ['brand', 'visual']),
  sage: def('Sage', 'Strategy Analyst', ['strategy', 'market']),
  aria: def('Aria', 'Analytics & Perf.', ['metric']),
  flux: def('Flux', 'Automation', ['workflow']),
  seo_research: def('SEO', 'SEO Keyword Research', ['keyword']),
  hook_writing: def('Hook', 'Hook Writing', ['hook']),
  social_caption: def('Caption', 'Social Caption', ['caption']),
  video_script: def('Script', 'Video Script', ['video']),
  ad_copy: def('Ads', 'Ad Copy', ['copy']),
  meta_ads: def('Meta', 'Paid Social Manager', ['paid']),
  campaign_brief: def('Brief', 'Campaign Brief Builder', ['campaign']),
  thumbnail_design: def('Thumb', 'Thumbnail Design', ['thumbnail']),
  calculator: def('Ledger', 'Credit Calculator'),
  sales_caller: def('Rune', 'Sales Caller'),
};
const keysOf = (text: string) => skills.rankSkills(text, DEFS).map((entry) => entry.key);

// ── Choosing skills ──────────────────────────────────────────────────────────

test('skills: a specialist outside the old four can be picked', () => {
  const ranked = keysOf('Find the SEO keywords we should rank for and write hooks for a video about them');
  assert.ok(ranked.includes('seo_research'), ranked.join(','));
  assert.ok(ranked.includes('hook_writing'), ranked.join(','));
  assert.ok(ranked.includes('video_script'), ranked.join(','));
});

test('skills: the main assistant and the acting skills are never part of a plan', () => {
  const ranked = keysOf('content writer credit calculator sales caller brand strategy');
  for (const key of ['daky', 'calculator', 'sales_caller']) assert.ok(!ranked.includes(key), key);
});

test('skills: a request that plainly names several crafts is a plan with no model', () => {
  const ranked = skills.rankSkills('Build a launch campaign: the competitor strategy, the ad copy, and the paid social budget on Meta ads', DEFS);
  const plan = skills.clearPlan(ranked);
  assert.ok(plan, 'expected a clear plan');
  assert.ok(plan!.includes('sage') && plan!.includes('ad_copy') && plan!.includes('meta_ads'), plan!.join(','));
  assert.ok(plan!.length <= skills.MAX_PLAN_SKILLS);
});

test('skills: one craft is not a team plan, and nothing matching offers nothing', () => {
  assert.equal(skills.clearPlan(skills.rankSkills('Give me keyword ideas', DEFS)), null);
  assert.deepEqual(keysOf('hello there'), []);
  assert.deepEqual(skills.shortlist(skills.rankSkills('hello there', DEFS)), []);
});

test('skills: a memory keyword alone is not a clear match', () => {
  const ranked = skills.rankSkills('our brand voice and our target market', DEFS);
  assert.equal(skills.clearPlan(ranked), null, JSON.stringify(ranked));
});

// ── Order ────────────────────────────────────────────────────────────────────

test('order: skills that do not build on each other run together', () => {
  assert.deepEqual(skills.planWaves(['nova', 'aria', 'flux']), [['nova', 'aria', 'flux']]);
});

test('order: a skill that builds on another waits for it', () => {
  const waves = skills.planWaves(['social_caption', 'hook_writing', 'sage']);
  const at = (key: string) => waves.findIndex((wave) => wave.includes(key));
  assert.ok(at('sage') < at('hook_writing'), JSON.stringify(waves));
  assert.ok(at('hook_writing') < at('social_caption'), JSON.stringify(waves));
  assert.deepEqual(skills.buildsOn('social_caption', ['social_caption', 'hook_writing', 'sage']), ['hook_writing']);
  assert.deepEqual(skills.buildsOn('sage', ['social_caption', 'hook_writing', 'sage']), []);
});

test('order: a loop in the hand-off map cannot hold a plan up', () => {
  const loop = { a: ['b'], b: ['c'], c: ['a'] };
  const waves = skills.planWaves(['a', 'b', 'c'], loop);
  assert.deepEqual(waves.flat().sort(), ['a', 'b', 'c']);
  const twoWay = skills.planWaves(['aria', 'sage'], { aria: ['sage'], sage: ['aria'] });
  assert.deepEqual(twoWay, [['aria'], ['sage']]);
});

test('order: every skill is placed exactly once', () => {
  const keys = ['sage', 'campaign_brief', 'meta_ads', 'ad_copy'];
  assert.deepEqual(skills.planWaves(keys).flat().sort(), [...keys].sort());
});

// ── Strength ─────────────────────────────────────────────────────────────────

test('strength: graded by what the step asks for, not by the skill', () => {
  const small = skills.gradeStep({ task: 'Give a quick list of hashtags', request: 'hashtags for my bakery' });
  assert.equal(small.strength, 'low', JSON.stringify(small));
  const big = skills.gradeStep({ task: 'Analyse the competitors, compare our positioning and decide the strategy', request: 'x'.repeat(1000) });
  assert.equal(big.strength, 'high', JSON.stringify(big));
  const plain = skills.gradeStep({ task: 'Advise on the creative direction for this launch across our channels.', request: 'We are launching a new product line next month and want it to feel premium across Instagram and email.' });
  assert.equal(plain.strength, 'medium', JSON.stringify(plain));
});

test('strength: work built on earlier results counts', () => {
  const alone = skills.gradeStep({ task: 'Advise on the creative direction for this launch across our channels.', request: 'We are launching a new product line next month and want it to feel premium across Instagram and email.' });
  const built = skills.gradeStep({ task: 'Advise on the creative direction for this launch across our channels.', request: 'We are launching a new product line next month and want it to feel premium across Instagram and email.', buildsOn: 2 });
  assert.equal(built.score, alone.score + 1);
});

test('strength: each grade buys more room, and high is named for the paid-model router', () => {
  const { low, medium, high } = skills.STRENGTH_BUDGET;
  assert.ok(low.maxTokens < medium.maxTokens && medium.maxTokens < high.maxTokens);
  assert.equal(low.feature('sage'), 'team_agent_sage');
  assert.match(high.feature('sage'), /(^|_)strategy(_|$)/);
});

test('strength: steps are counted from lists and from words', () => {
  assert.equal(skills.partsIn('Write the note.'), 1);
  assert.equal(skills.partsIn('1. Read\n2. Compare\n3. Write'), 3);
  assert.equal(skills.partsIn('Audit it, then write it, and finally send it.'), 3);
});

// ── The plan the client is sent ──────────────────────────────────────────────

test('plan: built from our definitions, in running order, with what each builds on', () => {
  const plan = skills.buildPlan(
    [{ key: 'social_caption', task: 'Write captions' }, { key: 'hook_writing', task: 'Write hooks' }, { key: 'made_up', task: 'x' }, { key: 'daky', task: 'x' }],
    DEFS,
    'Hooks then captions',
  );
  assert.ok(plan);
  assert.deepEqual(plan!.agents.map((a) => a.key), ['hook_writing', 'social_caption']);
  assert.equal(plan!.agents[1].name, 'Caption');
  assert.deepEqual(plan!.agents[1].after, ['hook_writing']);
  assert.deepEqual(plan!.agents[0].after, []);
});

test('plan: fewer than two real skills is not a plan', () => {
  assert.equal(skills.buildPlan([{ key: 'sage' }, { key: 'made_up' }], DEFS, ''), null);
  assert.equal(skills.buildPlan([{ key: 'sage' }, { key: 'sage' }], DEFS, ''), null);
});

test('plan: never more than the limit, and a missing task is filled in', () => {
  const plan = skills.buildPlan(['nova', 'sage', 'aria', 'flux', 'seo_research', 'ad_copy'].map((key) => ({ key })), DEFS, '');
  assert.equal(plan!.agents.length, skills.MAX_PLAN_SKILLS);
  assert.ok(plan!.agents.every((a) => a.task.length > 0));
});

test('hand-over: earlier results are passed on, and empty ones are not', () => {
  const text = skills.handedOver([{ name: 'Hook', analysis: 'Lead with the price.' }, { name: 'Sage', analysis: '  ' }]);
  assert.match(text, /Hook: Lead with the price\./);
  assert.ok(!text.includes('Sage'));
  assert.equal(skills.handedOver([{ name: 'Sage', analysis: '' }]), '');
});

test('identity: one assistant using a skill', () => {
  const said = skills.skillIdentity(DEFS.sage, 'Sage');
  assert.match(said, /one assistant/);
  assert.match(said, /Sage \(Strategy Analyst\)/);
});
