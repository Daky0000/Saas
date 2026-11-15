import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';

// A produced video: a storyboard of scenes, each filmed as one clip, joined
// into one file. The storyboard, the prompts and the price are pure; the join
// is tested against real ffmpeg when the machine has it.

const production = await import('../src/server/videoProduction.ts');
const actions = await import('../src/server/chatActions.ts');
const playbook = await import('../src/server/accountPlaybook.ts');

const STORY = {
  title: 'Saturday loaves',
  look: 'The same baker in a blue apron, a small brick bakery, warm morning light',
  music: 'Warm acoustic guitar, unhurried',
  caption: 'Fresh at 7.',
  scenes: [
    { beat: 'hook', visual: 'A crust cracking as a loaf is torn open', action: 'Steam rises', camera: 'Slow push in', voiceover: 'This is 6am.', on_screen: 'Baked at 6am', seconds: 5 },
    { beat: 'proof', visual: 'Hands shaping dough on a floured bench', seconds: 9 },
    { beat: 'call to action', visual: 'The shop door opening onto the street', on_screen: 'Open Saturdays from 7', seconds: 4 },
  ],
};

// ── The storyboard ───────────────────────────────────────────────────────────

test('storyboard: scenes are numbered, timed to 5 or 10 seconds, and totalled', () => {
  const p = production.normalizeProduction(STORY)!;
  assert.deepEqual(p.scenes.map((s) => s.n), [1, 2, 3]);
  assert.deepEqual(p.scenes.map((s) => s.seconds), [5, 10, 5]);
  assert.equal(production.totalSeconds(p), 20);
  assert.equal(p.aspect_ratio, '9:16');
  assert.equal(p.hook, 'This is 6am.');
});

test('storyboard: a scene with nothing to film is dropped, and none left is no storyboard', () => {
  const p = production.normalizeProduction({ scenes: [{ visual: '  ' }, { visual: 'A loaf' }] })!;
  assert.equal(p.scenes.length, 1);
  assert.equal(p.scenes[0].n, 1);
  assert.equal(production.normalizeProduction({ scenes: [{ voiceover: 'words only' }] }), null);
  assert.equal(production.normalizeProduction({}), null);
});

test('storyboard: never more scenes or seconds than the limits', () => {
  const many = production.normalizeProduction({ scenes: Array.from({ length: 20 }, () => ({ visual: 'A loaf', seconds: 10 })) })!;
  assert.ok(many.scenes.length <= production.MAX_SCENES);
  assert.ok(production.totalSeconds(many) <= production.MAX_TOTAL_SECONDS);
});

test('storyboard: read out of a model reply that wraps the JSON', () => {
  const p = production.parseStoryboard(`Here you go:\n\`\`\`json\n${JSON.stringify(STORY)}\n\`\`\`\nEnjoy.`, { aspect_ratio: '1:1' })!;
  assert.equal(p.scenes.length, 3);
  assert.equal(p.aspect_ratio, '1:1');
  assert.equal(production.parseStoryboard('no json here'), null);
  assert.equal(production.parseStoryboard('{ broken'), null);
});

test('storyboard: a target length is cut into about one scene per five seconds', () => {
  assert.equal(production.scenesFor(20), 4);
  assert.equal(production.scenesFor(5), 2);
  assert.equal(production.scenesFor(600), production.MAX_SCENES);
  assert.equal(production.scenesFor(undefined), 4);
});

// ── What the video model is asked for ────────────────────────────────────────

test('prompt: every scene carries the shared look, and never asks for words in the picture', () => {
  const p = production.normalizeProduction(STORY)!;
  for (const scene of p.scenes) {
    const prompt = production.scenePrompt(p, scene);
    assert.ok(prompt.includes('blue apron'), prompt);
    assert.match(prompt, /No on-screen text/);
    assert.ok(!prompt.includes('Baked at 6am'), 'the on-screen line is burned in later, not asked of the model');
  }
  assert.match(production.scenePrompt(p, p.scenes[0]), /Camera: Slow push in\./);
});

test('script: one readable line per scene', () => {
  const lines = production.scriptLines(production.normalizeProduction(STORY)!);
  assert.equal(lines.length, 3);
  assert.match(lines[0], /^Scene 1 \(5 s, hook\): A crust cracking/);
  assert.match(lines[0], /This is 6am\./);
});

test('captions: wrapped to fit the frame, three lines at most', () => {
  const wrapped = production.wrapCaption('Open every Saturday morning from seven until the bread is gone', '9:16');
  const lines = wrapped.split('\n');
  assert.ok(lines.length > 1 && lines.length <= 3, wrapped);
  assert.ok(lines.every((l) => l.length <= 24), wrapped);
  assert.equal(production.wrapCaption('', '9:16'), '');
  assert.equal(production.wrapCaption('Short', '16:9'), 'Short');
});

test('frame: the shape follows the aspect ratio', () => {
  assert.deepEqual(production.frameSize('9:16'), { width: 1080, height: 1920 });
  assert.deepEqual(production.frameSize('16:9'), { width: 1920, height: 1080 });
  assert.equal(production.normalizeAspect('4:3'), '9:16');
});

// ── The price ────────────────────────────────────────────────────────────────

test('price: the sum of the scenes, plus the music, shown scene by scene', () => {
  const input = { production: STORY };
  const p = actions.productionOf(input)!;
  const clips = p.scenes.reduce((sum: number, s: any) => sum + actions.sceneCredits(input, s), 0);
  const music = actions.productionMusicCredits(input, p);
  assert.ok(clips > 0 && music > 0);
  const est = actions.estimateToolCredits('magnific_produce_video', input)!;
  assert.equal(est.credits, clips + music);
  assert.match(est.label, /Saturday loaves/);
  assert.equal(est.lines.filter((l: string) => l.startsWith('Scene ')).length, 3);
  // A 10 second scene costs twice a 5 second one.
  assert.equal(actions.sceneCredits(input, p.scenes[1]), 2 * actions.sceneCredits(input, p.scenes[0]));
});

test('price: no music when it is switched off, and nothing to price without a storyboard', () => {
  const input = { production: STORY, music: false };
  assert.equal(actions.productionMusicCredits(input, actions.productionOf(input)!), 0);
  assert.equal(actions.estimateToolCredits('magnific_produce_video', { brief: 'a video' }), null);
});

test('price: the planned storyboard wins over scenes left on the call', () => {
  const p = actions.productionOf({ production: STORY, scenes: [{ visual: 'Something else' }] })!;
  assert.equal(p.scenes.length, 3);
});

// ── The growth plan ──────────────────────────────────────────────────────────

test('growth plan: a change keeps what it does not name', () => {
  const first = playbook.mergePlan(playbook.EMPTY_PLAN, { goal: 'Fill the Saturday classes', metric: 'bookings', groups: [{ name: 'Myth Monday', format: 'reel', cadence: 'every Monday' }] });
  const second = playbook.mergePlan(first, { target: '30 a month' });
  assert.equal(second.goal, 'Fill the Saturday classes');
  assert.equal(second.target, '30 a month');
  assert.equal(second.groups.length, 1);
});

test('growth plan: a group is matched by name, updated, added and dropped', () => {
  let plan = playbook.mergePlan(playbook.EMPTY_PLAN, { groups: [{ name: 'Myth Monday', format: 'reel', purpose: 'Bust one myth' }, { name: 'Member wins' }] });
  plan = playbook.mergePlan(plan, { groups: [{ name: 'myth monday', cadence: 'weekly' }, { name: 'Coach tips' }], remove_groups: ['MEMBER WINS'] });
  assert.deepEqual(plan.groups.map((g: any) => g.name), ['Myth Monday', 'Coach tips']);
  assert.equal(plan.groups[0].cadence, 'weekly');
  assert.equal(plan.groups[0].format, 'reel', 'a field the change did not give is kept');
  assert.equal(plan.groups[0].purpose, 'Bust one myth');
});

test('growth plan: never more groups than the limit, and a nameless group is ignored', () => {
  const plan = playbook.mergePlan(playbook.EMPTY_PLAN, { groups: [...Array.from({ length: 12 }, (_, i) => ({ name: `Group ${i}` })), { purpose: 'no name' }] });
  assert.equal(plan.groups.length, playbook.MAX_GROUPS);
});

test('growth plan: with none the assistant is told to set one; with one it reads it', () => {
  assert.match(playbook.growthPlanBlock(playbook.EMPTY_PLAN), /set_growth_plan/);
  assert.equal(playbook.growthPlanForPlanner(playbook.EMPTY_PLAN), '');
  const plan = playbook.mergePlan(playbook.EMPTY_PLAN, { goal: 'Fill the Saturday classes', target: '30 bookings', groups: [{ name: 'Myth Monday', format: 'reel' }] });
  const block = playbook.growthPlanBlock(plan);
  assert.match(block, /Goal: Fill the Saturday classes/);
  assert.match(block, /Myth Monday \[reel\]/);
  assert.match(playbook.growthPlanForPlanner(plan), /content groups/);
});

// ── The join, against real ffmpeg ────────────────────────────────────────────

const ffmpeg = process.env.FFMPEG_PATH || 'ffmpeg';
const hasFfmpeg = spawnSync(ffmpeg, ['-version'], { stdio: 'ignore' }).status === 0;

test('join: clips of different shapes, with and without sound, become one video', { skip: hasFfmpeg ? false : 'ffmpeg is not installed here' }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'production-test-'));
  const make = (name: string, args: string[]) => execFileSync(ffmpeg, ['-y', '-hide_banner', '-loglevel', 'error', ...args, join(dir, name)]);
  // One vertical clip with no sound, one wide clip with sound, and a music track.
  make('a.mp4', ['-f', 'lavfi', '-i', 'testsrc=size=360x640:rate=24:duration=2', '-pix_fmt', 'yuv420p']);
  make('b.mp4', ['-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=25:duration=3', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=3', '-pix_fmt', 'yuv420p', '-shortest']);
  make('m.mp3', ['-f', 'lavfi', '-i', 'sine=frequency=220:duration=2']);
  const server = createServer((req, res) => {
    try { res.end(readFileSync(join(dir, String(req.url).replace(/^\//, '')))); } catch { res.statusCode = 404; res.end(); }
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${(server.address() as any).port}`;
  try {
    production.resetFfmpegCheckForTests();
    const cut = await production.assembleVideo({ clips: [`${base}/a.mp4`, `${base}/b.mp4`], captions: ['Baked at 6am', ''], musicUrl: `${base}/m.mp3`, aspect: '9:16' });
    assert.ok(cut.video.length > 10_000);
    assert.equal(cut.scored, true);
    // Where the caption font is known to be installed (CI), the line must have been burned in.
    if (process.env.FFMPEG_FONT) assert.equal(cut.captioned, true);
    const out = join(dir, 'out.mp4');
    (await import('node:fs')).writeFileSync(out, cut.video);
    const probe = spawnSync(ffmpeg, ['-hide_banner', '-i', out], { encoding: 'utf8' }).stderr;
    assert.match(probe, /Video: h264.*1080x1920/s, probe);
    assert.match(probe, /Audio: aac/, probe);
    const duration = /Duration: 00:00:(\d+\.\d+)/.exec(probe);
    assert.ok(duration && Math.abs(Number(duration[1]) - 5) < 0.6, `expected about 5 s, got ${duration?.[1]}`);
    // A missing clip fails the join rather than shipping a shorter video silently.
    await assert.rejects(production.assembleVideo({ clips: [`${base}/a.mp4`, `${base}/missing.mp4`], aspect: '9:16' }));
  } finally {
    server.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
