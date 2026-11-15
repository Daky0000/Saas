import { spawn } from 'node:child_process';
import { copyFile, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// ─────────────────────────────────────────────────────────────────────────────
// A produced video: one idea carried from a script, through a storyboard of
// scenes, to one clip per scene, joined into a single file with its captions
// and music.
//
// The first half of this file is pure (the storyboard's shape, each scene's
// prompt, what it costs). The second half joins the clips with ffmpeg; when
// ffmpeg is not on the machine the caller is told so and keeps the clips.
// ─────────────────────────────────────────────────────────────────────────────

/** Most scenes in one production. Each is one generated clip. */
export const MAX_SCENES = 8;
/** A production's length limits, in seconds. */
export const MIN_TOTAL_SECONDS = 5;
export const MAX_TOTAL_SECONDS = 60;
export const DEFAULT_TOTAL_SECONDS = 20;

export type Aspect = '9:16' | '16:9' | '1:1';

export interface Scene {
  /** 1-based position in the video. */
  n: number;
  /** What this scene is for: hook, problem, proof, offer, call to action… */
  beat: string;
  /** What is in frame. */
  visual: string;
  /** What happens in the shot. */
  action: string;
  /** How the camera moves. */
  camera: string;
  /** The line spoken or read over the scene. */
  voiceover: string;
  /** The few words burned onto the scene, for viewers watching muted. */
  on_screen: string;
  seconds: 5 | 10;
}

export interface Production {
  title: string;
  /** The first line a viewer hears or reads. */
  hook: string;
  /** One sentence every scene shares: the subject, the place, the palette, the light. */
  look: string;
  /** The music to score it with; empty for none. */
  music: string;
  /** The caption to post it with. */
  caption: string;
  aspect_ratio: Aspect;
  scenes: Scene[];
}

/** What the storyboard writer is told. It replies with one JSON object and nothing else. */
export const STORYBOARD_SYSTEM = [
  'You are the director of short social videos for ONE specific business. You write the hook, the script and the storyboard so that the video could only have been made for this business. You reply ONLY with JSON.',
  'Shape: {"title": string, "hook": string, "look": string, "music": string, "caption": string, "scenes": [{"beat": string, "visual": string, "action": string, "camera": string, "voiceover": string, "on_screen": string, "seconds": 5 | 10}]}',
  'Rules:',
  '- Scene 1 is the hook: the first two seconds must stop the scroll with something the viewer can see — a result, a problem in progress, a surprising object or moment. Never a logo, a title card or a greeting.',
  '- One idea per scene. Each scene is a single continuous shot that a camera could film: say exactly what is in frame, what happens, and how the camera moves. No montages, no split screens, no text in the picture.',
  '- The scenes tell one story in order: hook, then the problem or desire, then the proof or the product at work, then the offer, and the last scene is the call to action.',
  '- "look" is one sentence that every scene shares so the cuts match: the recurring person or product (described the same way each time), the place, the palette, the light.',
  '- "voiceover" is the line said or read over the scene, in the brand\'s voice, as people speak. "on_screen" is at most 8 words, for viewers watching with the sound off.',
  '- "music" describes the track in one line (mood, tempo, instruments), with no artist or song names. "caption" is the post\'s caption, native to the platform.',
  '- Everything comes from this business: its real product, service, customers, place and offer. Nothing invented — no made-up statistics, prices, awards, reviews or people\'s names.',
].join('\n');

const clean = (value: unknown, max: number): string => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

export function normalizeAspect(value: unknown, platform?: unknown): Aspect {
  const v = String(value ?? '').trim();
  if (v === '9:16' || v === '16:9' || v === '1:1') return v;
  // Every feed and short is vertical; only a surface named as wide is not.
  return /long|wide|landscape/i.test(String(platform ?? '')) ? '16:9' : '9:16';
}

/** A clip is 5 or 10 seconds: the lengths every video model here offers. */
export function sceneSeconds(value: unknown): 5 | 10 {
  return Number(value) >= 8 ? 10 : 5;
}

/**
 * A storyboard, cleaned: from the tool's own arguments or from a model's
 * JSON. Scenes with nothing to film are dropped; at most MAX_SCENES are kept
 * and the total never passes MAX_TOTAL_SECONDS. Null when no scene is left.
 */
export function normalizeProduction(input: any): Production | null {
  const raw: any[] = Array.isArray(input?.scenes) ? input.scenes : [];
  const scenes: Scene[] = [];
  let total = 0;
  for (const s of raw) {
    if (scenes.length >= MAX_SCENES) break;
    const visual = clean(s?.visual ?? s?.shot ?? s?.description, 500);
    if (!visual) continue;
    const seconds = sceneSeconds(s?.seconds ?? s?.duration);
    if (total + seconds > MAX_TOTAL_SECONDS) break;
    total += seconds;
    scenes.push({
      n: scenes.length + 1,
      beat: clean(s?.beat ?? s?.purpose, 40),
      visual,
      action: clean(s?.action, 300),
      camera: clean(s?.camera, 160),
      voiceover: clean(s?.voiceover ?? s?.vo ?? s?.line, 300),
      on_screen: clean(s?.on_screen ?? s?.on_screen_text ?? s?.text, 80),
      seconds,
    });
  }
  if (!scenes.length) return null;
  return {
    title: clean(input?.title, 120) || 'Untitled video',
    hook: clean(input?.hook, 200) || scenes[0].voiceover || scenes[0].on_screen,
    look: clean(input?.look ?? input?.style, 400),
    music: clean(input?.music, 200),
    caption: clean(input?.caption, 1200),
    aspect_ratio: normalizeAspect(input?.aspect_ratio, input?.platform),
    scenes,
  };
}

/** A storyboard out of a model's reply, which may wrap the JSON in prose or a code fence. */
export function parseStoryboard(raw: string, defaults: { aspect_ratio?: unknown; platform?: unknown } = {}): Production | null {
  const text = String(raw ?? '');
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    const parsed = JSON.parse(text.slice(start, end + 1));
    return normalizeProduction({ ...parsed, aspect_ratio: defaults.aspect_ratio ?? parsed?.aspect_ratio, platform: defaults.platform });
  } catch {
    return null;
  }
}

export function totalSeconds(production: Production): number {
  return production.scenes.reduce((sum, s) => sum + s.seconds, 0);
}

/** How many scenes a target length is cut into: about one every five seconds, never fewer than two. */
export function scenesFor(seconds: unknown): number {
  const target = Math.min(Math.max(Number(seconds) || DEFAULT_TOTAL_SECONDS, MIN_TOTAL_SECONDS), MAX_TOTAL_SECONDS);
  return Math.min(MAX_SCENES, Math.max(2, Math.round(target / 5)));
}

/**
 * What the video model is asked for, one scene at a time. The look line is
 * repeated in every scene so the subject, place and light stay the same
 * across cuts. Words are never asked for in the picture — video models
 * garble them — the on-screen line is burned in when the clips are joined.
 */
export function scenePrompt(production: Production, scene: Scene): string {
  const parts = [
    scene.visual,
    scene.action,
    scene.camera ? `Camera: ${scene.camera}` : '',
    production.look ? `Same look in every scene: ${production.look}` : '',
    'No on-screen text, no captions, no subtitles, no logos, no watermark.',
  ].filter(Boolean).map((p) => (/[.!?]$/.test(p) ? p : `${p}.`));
  return parts.join(' ').slice(0, 2400);
}

/** The script as the user reads it: one line per scene. */
export function scriptLines(production: Production): string[] {
  return production.scenes.map((s) => {
    const said = s.voiceover || s.on_screen;
    return `Scene ${s.n} (${s.seconds} s${s.beat ? `, ${s.beat}` : ''}): ${s.visual}${said ? ` — “${said}”` : ''}`.slice(0, 260);
  });
}

/** Breaks a caption into short lines that fit the frame. */
export function wrapCaption(text: string, aspect: Aspect): string {
  const width = aspect === '16:9' ? 42 : aspect === '1:1' ? 30 : 24;
  const words = clean(text, 120).split(' ').filter(Boolean);
  const lines: string[] = [];
  let line = '';
  for (const word of words) {
    if (line && `${line} ${word}`.length > width) { lines.push(line); line = word; } else line = line ? `${line} ${word}` : word;
  }
  if (line) lines.push(line);
  return lines.slice(0, 3).join('\n');
}

export function frameSize(aspect: Aspect): { width: number; height: number } {
  if (aspect === '16:9') return { width: 1920, height: 1080 };
  if (aspect === '1:1') return { width: 1080, height: 1080 };
  return { width: 1080, height: 1920 };
}

// ── Joining the clips ────────────────────────────────────────────────────────

const ffmpegBin = () => process.env.FFMPEG_PATH || 'ffmpeg';
/** The caption font: DejaVu on the production image; FFMPEG_FONT overrides it. */
const fontPath = () => process.env.FFMPEG_FONT || '/usr/share/fonts/dejavu/DejaVuSans-Bold.ttf';
/** A clip larger than this is not downloaded. */
const MAX_CLIP_BYTES = 150 * 1024 * 1024;

function run(args: string[], cwd: string, timeoutMs = 240_000): Promise<{ code: number; stderr: string }> {
  return new Promise((resolve) => {
    let stderr = '';
    let child;
    try {
      child = spawn(ffmpegBin(), args, { cwd, windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
    } catch (err) {
      resolve({ code: -1, stderr: err instanceof Error ? err.message : String(err) });
      return;
    }
    const timer = setTimeout(() => { child.kill('SIGKILL'); }, timeoutMs);
    // Only the tail matters: ffmpeg says why it stopped on its last lines.
    child.stderr?.on('data', (chunk: Buffer) => { stderr = (stderr + chunk.toString('utf8')).slice(-6000); });
    child.on('error', (err) => { clearTimeout(timer); resolve({ code: -1, stderr: err.message }); });
    child.on('close', (code) => { clearTimeout(timer); resolve({ code: code ?? -1, stderr }); });
  });
}

let available: Promise<boolean> | null = null;

/** Whether ffmpeg can be run here. Asked once per process. */
export function ffmpegAvailable(): Promise<boolean> {
  available ??= run(['-version'], tmpdir(), 15_000).then((r) => r.code === 0);
  return available;
}

export function resetFfmpegCheckForTests(): void { available = null; }

async function download(url: string, to: string): Promise<void> {
  const res = await fetch(url, { signal: AbortSignal.timeout(120_000) });
  if (!res.ok) throw new Error(`A clip could not be downloaded (${res.status})`);
  const bytes = Buffer.from(await res.arrayBuffer());
  if (!bytes.length) throw new Error('A clip came back empty');
  if (bytes.length > MAX_CLIP_BYTES) throw new Error('A clip is too large to join');
  await writeFile(to, bytes);
}

export interface AssembleInput {
  /** The clips, in running order. */
  clips: string[];
  /** The line burned onto each clip, by position; empty for none. */
  captions?: string[];
  /** A music track laid quietly under the whole video. */
  musicUrl?: string | null;
  aspect: Aspect;
}

export interface AssembleResult {
  video: Buffer;
  /** Whether the captions were burned in (they are skipped when the font is missing). */
  captioned: boolean;
  /** Whether the music was laid under it. */
  scored: boolean;
}

/**
 * Joins the clips into one MP4. Every clip is first brought to the same
 * frame, frame rate and audio layout (a clip with no sound gets a silent
 * track), so clips from different runs join cleanly. Throws with ffmpeg's own
 * last words when a step fails; the caller keeps the separate clips.
 */
export async function assembleVideo(input: AssembleInput): Promise<AssembleResult> {
  if (!input.clips.length) throw new Error('No clips to join');
  if (!(await ffmpegAvailable())) throw new Error('ffmpeg is not installed on this server');
  const dir = await mkdtemp(join(tmpdir(), 'production-'));
  try {
    const { width, height } = frameSize(input.aspect);
    // The font is copied beside the clips so the filter can name it without a path to escape.
    const hasFont = await copyFile(fontPath(), join(dir, 'font.ttf')).then(() => true).catch(() => false);
    let captioned = false;

    await Promise.all(input.clips.map((url, i) => download(url, join(dir, `in${i}.mp4`))));

    for (let i = 0; i < input.clips.length; i++) {
      // ffmpeg lists a file's streams on stderr (and exits non-zero, having no output to write).
      const probe = await run(['-hide_banner', '-i', `in${i}.mp4`], dir, 30_000);
      const hasAudio = /Stream #\d+:\d+.*: Audio:/.test(probe.stderr);
      const filters = [
        `scale=${width}:${height}:force_original_aspect_ratio=increase`,
        `crop=${width}:${height}`,
        'fps=30',
        'format=yuv420p',
      ];
      const caption = hasFont ? wrapCaption(input.captions?.[i] ?? '', input.aspect) : '';
      if (caption) {
        await writeFile(join(dir, `cap${i}.txt`), caption, 'utf8');
        filters.push(`drawtext=fontfile=font.ttf:textfile=cap${i}.txt:fontcolor=white:fontsize=${Math.round(height / 26)}:line_spacing=10:box=1:boxcolor=black@0.55:boxborderw=22:x=(w-text_w)/2:y=h*0.74-text_h/2`);
        captioned = true;
      }
      const args = ['-y', '-hide_banner', '-i', `in${i}.mp4`];
      if (!hasAudio) args.push('-f', 'lavfi', '-i', 'anullsrc=channel_layout=stereo:sample_rate=44100');
      args.push(
        '-vf', filters.join(','),
        '-map', '0:v:0', '-map', hasAudio ? '0:a:0' : '1:a:0',
        '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '21', '-threads', '2',
        '-c:a', 'aac', '-ar', '44100', '-ac', '2',
        '-shortest', `n${i}.mp4`,
      );
      const made = await run(args, dir);
      if (made.code !== 0) throw new Error(`Scene ${i + 1} could not be prepared: ${made.stderr.split('\n').filter(Boolean).slice(-2).join(' ').slice(0, 300)}`);
    }

    await writeFile(join(dir, 'list.txt'), input.clips.map((_, i) => `file 'n${i}.mp4'`).join('\n'), 'utf8');
    const joined = await run(['-y', '-hide_banner', '-f', 'concat', '-safe', '0', '-i', 'list.txt', '-c', 'copy', '-movflags', '+faststart', 'joined.mp4'], dir);
    if (joined.code !== 0) throw new Error(`The scenes could not be joined: ${joined.stderr.split('\n').filter(Boolean).slice(-2).join(' ').slice(0, 300)}`);

    let out = 'joined.mp4';
    let scored = false;
    if (input.musicUrl) {
      // Music is a finish, not the video: when it cannot be laid in, the joined cut still ships.
      const got = await download(input.musicUrl, join(dir, 'music.bin')).then(() => true).catch(() => false);
      if (got) {
        const mixed = await run([
          '-y', '-hide_banner', '-i', 'joined.mp4', '-stream_loop', '-1', '-i', 'music.bin',
          '-filter_complex', '[1:a]volume=0.22[m];[0:a][m]amix=inputs=2:duration=first:dropout_transition=0[a]',
          '-map', '0:v:0', '-map', '[a]', '-c:v', 'copy', '-c:a', 'aac', '-ar', '44100', '-ac', '2',
          '-shortest', '-movflags', '+faststart', 'scored.mp4',
        ], dir);
        if (mixed.code === 0 && (await stat(join(dir, 'scored.mp4')).then((s) => s.size > 0).catch(() => false))) { out = 'scored.mp4'; scored = true; }
      }
    }
    return { video: await readFile(join(dir, out)), captioned, scored };
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
}
