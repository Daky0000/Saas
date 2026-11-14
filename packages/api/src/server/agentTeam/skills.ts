// ─────────────────────────────────────────────────────────────────────────────
// One assistant, many skills: the pure rules behind a team plan.
//
// The team plan used to be a roster of four. The router's prompt named Nova,
// Sage, Aria and Flux, so the other eighteen specialists could never be picked
// for a plan however plainly the request asked for them. Everyone picked ran at
// once, so the caption writer wrote before the hook it was meant to build on
// existed, and every step got the same small model and the same 350 tokens
// whether it was a tagline or a campaign strategy.
//
// This is the same shape the OS workforce moved to: one orchestrator, and the
// specialists are the skills it holds.
//
//  - `rankSkills` scores every skill against the request, on its words alone.
//    A clear set of matches is a plan with no model call; an unclear one gives
//    the router model a shortlist to choose from, and nothing outside it.
//  - `planWaves` orders the chosen skills. Skills that do not build on each
//    other run together; a skill that builds on another (the existing
//    `AGENT_HANDOFFS` map says who builds on whom) waits for it and is handed
//    its result.
//  - `gradeStep` grades each step low, medium or high from what the step asks
//    for, which decides how much room it gets and which paid model answers
//    when the free ones cannot.
//
// No database or network access here, so every rule is unit-testable.
// ─────────────────────────────────────────────────────────────────────────────

import { AGENT_HANDOFFS } from './policy.ts';

export type SkillDef = { name: string; role: string; icon: string; color: string; memoryKeywords: string[] };

/** Skills that are never part of a team plan: the main assistant itself, and two that act rather than advise. */
export const NOT_PLAN_SKILLS = new Set(['daky', 'calculator', 'sales_caller']);

/**
 * What a person says when they want each skill, beyond its role's own words.
 * Plain words a small-business owner types, not marketing jargon.
 */
const ASKS: Record<string, RegExp> = {
  nova: /\b(?:creative|visuals?|look and feel|brand (?:identity|style|look)|art direction|moodboard|aesthetic|design direction)\b/i,
  sage: /\b(?:strateg\w*|position\w*|competitors?|go[- ]to[- ]market|roadmap|differentiat\w*|priorit\w*)\b/i,
  aria: /\b(?:analytics?|performance|metrics?|kpis?|numbers|results|what(?:'s| is) working|engagement rate|reach|conversion rate|report)\b/i,
  flux: /\b(?:automat\w*|workflows?|schedul\w*|posting times?|cadence|trigger\w*|sequence)\b/i,
  trend_research: /\b(?:trends?|trending|viral|what(?:'s| is) hot|topics? to cover)\b/i,
  audience_research: /\b(?:audience|persona|customers?|who (?:to|should we) target|pain points?|objections?|demographic\w*)\b/i,
  seo_research: /\b(?:seo|keywords?|search (?:terms?|traffic|ranking)|rank\w*|organic)\b/i,
  hook_writing: /\b(?:hooks?|headlines?|opening lines?|subject lines?|scroll[- ]stopp\w*)\b/i,
  social_caption: /\b(?:captions?|hashtags?|instagram post|linkedin post|tiktok post|social posts?)\b/i,
  video_script: /\b(?:video|scripts?|reels?|shorts|youtube|storyboard)\b/i,
  ad_copy: /\b(?:ad copy|ads?|advert\w*|call to action|cta|landing page copy)\b/i,
  thumbnail_design: /\b(?:thumbnails?|cover image)\b/i,
  meta_ads: /\b(?:meta ads?|facebook ads?|instagram ads?|paid social|ad budget|roas|ad spend|boost\w*)\b/i,
  campaign_brief: /\b(?:campaigns?|brief|launch(?:ing| plan)?|funnel|promotion plan)\b/i,
  promo: /\b(?:promo\w*|offers?|discounts?|sale|giveaway|flyer|poster)\b/i,
  quality: /\b(?:review|proofread|quality|on[- ]brand|tone check|consisten\w*)\b/i,
  planner: /\b(?:content (?:plan|calendar)|calendar|editorial|month of content|weekly plan|what to post)\b/i,
  sales_analyst: /\b(?:sales calls?|call recordings?|conversations?|transcripts?)\b/i,
  sales_insight: /\b(?:sales (?:pipeline|performance|numbers|insights?)|close rate|deals?|objection handling)\b/i,
};

export type RankedSkill = { key: string; score: number; matched: string[] };

function distinct(text: string, pattern: RegExp): string[] {
  const flags = pattern.flags.includes('g') ? pattern.flags : `${pattern.flags}g`;
  return [...new Set((text.match(new RegExp(pattern.source, flags)) ?? []).map((w) => w.toLowerCase()))];
}

/**
 * How well each skill fits a request, best first.
 *
 * What a person asks for in their own words counts most; the skill's memory
 * keywords count a little, because they are single common words ("content",
 * "brand") that turn up in most requests.
 */
export function rankSkills(text: string, defs: Record<string, SkillDef>): RankedSkill[] {
  const body = text.slice(0, 2000);
  const lower = body.toLowerCase();
  return Object.keys(defs)
    .filter((key) => !NOT_PLAN_SKILLS.has(key))
    .map((key) => {
      const asked = ASKS[key] ? distinct(body, ASKS[key]) : [];
      const keywords = defs[key].memoryKeywords.filter((word) => word.length >= 4 && lower.includes(word.toLowerCase()));
      const score = asked.length + Math.min(0.5, keywords.length * 0.25);
      return { key, score: Number(score.toFixed(2)), matched: asked.slice(0, 3) };
    })
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score);
}

/** The most skills one plan may use. More than this is a brief that should be two requests. */
export const MAX_PLAN_SKILLS = 4;

/**
 * The skills a request plainly needs, when the wording settles it.
 *
 * Two to four skills that each matched something the person actually said.
 * Fewer than two is not a team plan; a long tail of weak matches is not a clear
 * one — both are left to the router model, with the shortlist.
 */
export function clearPlan(ranked: RankedSkill[]): string[] | null {
  const strong = ranked.filter((entry) => entry.score >= 1);
  if (strong.length < 2 || strong.length > MAX_PLAN_SKILLS) return null;
  return strong.map((entry) => entry.key);
}

/** What the router model is offered: the best matches, never the whole team. */
export function shortlist(ranked: RankedSkill[], size = 7): string[] {
  return ranked.slice(0, size).map((entry) => entry.key);
}

/**
 * The order a plan's skills run in, as waves.
 *
 * Everything in a wave runs at the same time. A skill is placed after every
 * skill in the plan it builds on. A loop in the hand-off map (analytics feeds
 * strategy, strategy's work is measured by analytics) cannot hold a plan up:
 * whatever is left when nothing more can be placed runs together as the last
 * wave.
 */
export function planWaves(keys: string[], handoffs: Record<string, string[]> = AGENT_HANDOFFS): string[][] {
  const members = [...new Set(keys)];
  const inPlan = new Set(members);
  const upstream = new Map<string, Set<string>>(members.map((key) => [key, new Set<string>()]));
  for (const [from, targets] of Object.entries(handoffs)) {
    if (!inPlan.has(from)) continue;
    for (const to of targets) if (inPlan.has(to) && to !== from) upstream.get(to)!.add(from);
  }
  // A two-way edge is not an order. Keep the direction of whichever was named first in the plan.
  for (const a of members) {
    for (const b of [...upstream.get(a)!]) {
      if (upstream.get(b)!.has(a)) {
        if (members.indexOf(a) < members.indexOf(b)) upstream.get(a)!.delete(b);
        else upstream.get(b)!.delete(a);
      }
    }
  }

  const waves: string[][] = [];
  const placed = new Set<string>();
  while (placed.size < members.length) {
    const ready = members.filter((key) => !placed.has(key) && [...upstream.get(key)!].every((dep) => placed.has(dep)));
    const wave = ready.length > 0 ? ready : members.filter((key) => !placed.has(key));
    waves.push(wave);
    for (const key of wave) placed.add(key);
  }
  return waves;
}

/** The skills in the plan this one builds on: whose results it is handed. */
export function buildsOn(key: string, keys: string[], handoffs: Record<string, string[]> = AGENT_HANDOFFS): string[] {
  const waves = planWaves(keys, handoffs);
  const at = waves.findIndex((wave) => wave.includes(key));
  const earlier = new Set(waves.slice(0, Math.max(0, at)).flat());
  return Object.entries(handoffs)
    .filter(([from, targets]) => earlier.has(from) && targets.includes(key))
    .map(([from]) => from);
}

// ── Strength ─────────────────────────────────────────────────────────────────

export type Strength = 'low' | 'medium' | 'high';

const HARDER = /\b(?:strateg\w*|analy[sz]\w*|compar\w*|decid\w*|decision|priorit\w*|audit\w*|diagnos\w*|position\w*|roadmap|why|trade[- ]?offs?|evaluate|assess\w*|forecast\w*)\b/gi;
const EASIER = /\b(?:list|summar\w*|check|tag|shorten|rename|one[- ]liner|quick|brief|caption|hashtags?|title|headline|hook)\b/gi;

/** How many pieces of work a request asks for, in order. */
export function partsIn(text: string): number {
  const listed = (text.match(/^[ \t]*(?:\d{1,2}[.)]|[-*•])[ \t]+\S/gm) ?? []).length;
  const strung = (text.match(/\b(?:and then|then|after that|afterwards|finally|lastly)\b/gi) ?? []).length;
  return Math.max(listed, strung > 0 ? strung + 1 : 1);
}

/**
 * How demanding one step of a plan is.
 *
 * Read from what the step asks for, not from which skill it is: a strategist
 * asked for a one-line summary is a small job, and a caption writer asked to
 * compare three angles and decide is not. A step that builds on earlier work
 * has that work to weigh as well.
 */
export function gradeStep(input: { task: string; request: string; buildsOn?: number }): { strength: Strength; score: number; reasons: string[] } {
  const words = `${input.task}\n${input.request}`.slice(0, 4000);
  let score = 0;
  const reasons: string[] = [];
  const add = (points: number, why: string) => { score += points; reasons.push(`${why} (${points > 0 ? '+' : ''}${points})`); };

  const harder = [...new Set((input.task.match(HARDER) ?? []).map((w) => w.toLowerCase()))];
  if (harder.length) add(Math.min(2, harder.length), `asks to ${harder.slice(0, 3).join(', ')}`);
  const easier = [...new Set((input.task.match(EASIER) ?? []).map((w) => w.toLowerCase()))];
  if (easier.length && !harder.length) add(-1, `asks for ${easier.slice(0, 2).join(', ')}`);
  if (partsIn(words) >= 3) add(1, 'several steps in order');
  if ((input.buildsOn ?? 0) > 0) add(1, `builds on ${input.buildsOn} earlier result${input.buildsOn === 1 ? '' : 's'}`);
  if (input.request.length > 900) add(1, 'a long request');
  else if (input.request.length < 60 && input.task.length < 80) add(-1, 'a short request');

  const strength: Strength = score < 0 ? 'low' : score >= 3 ? 'high' : 'medium';
  return { strength, score, reasons };
}

/**
 * What each strength buys: room to answer, and the feature name the paid-model
 * router reads. `aiRouting.classifyTask` sends a small budget to the small
 * model and anything named strategy to the configured one, so the names here
 * are how a step's grade reaches that router without a second set of rules.
 */
export const STRENGTH_BUDGET: Record<Strength, { maxTokens: number; feature: (key: string) => string; sentences: string }> = {
  low: { maxTokens: 350, feature: (key) => `team_agent_${key}`, sentences: '2-3 sentences or a short bullet list' },
  medium: { maxTokens: 700, feature: (key) => `team_agent_${key}`, sentences: '4-6 sentences or a brief bullet list' },
  high: { maxTokens: 1200, feature: (key) => `team_strategy_${key}`, sentences: 'a focused analysis of up to 10 sentences, with the reasoning shown' },
};

/** One step, as the model that runs it is addressed: one assistant using a skill. */
export function skillIdentity(def: SkillDef | undefined, fallbackName: string): string {
  const name = def ? `${def.name} (${def.role})` : fallbackName;
  return `You are the DakyX marketing assistant: one assistant that holds every marketing skill and knows everything in this workspace. For this step you are using one skill: ${name}. Answer as that craft.`;
}

/** The earlier results a step builds on, as it is handed them. */
export function handedOver(results: Array<{ name: string; analysis: string }>): string {
  const useful = results.filter((result) => result.analysis.trim());
  if (useful.length === 0) return '';
  return [
    'Earlier work in this plan that yours builds on. Use it; do not repeat it. If it is wrong or thin, say so and work from the request instead:',
    ...useful.map((result) => `- ${result.name}: ${result.analysis.trim().slice(0, 900)}`),
  ].join('\n');
}

/**
 * A plan as the client is sent it: every field from our own definitions, never
 * from a model's reply. The model chooses keys and writes each task; it does
 * not get to name a skill that does not exist or restyle one that does.
 */
export function buildPlan(
  picks: Array<{ key: string; task?: string }>,
  defs: Record<string, SkillDef>,
  summary: string,
): { type: 'plan'; summary: string; agents: Array<{ key: string; name: string; icon: string; color: string; task: string; after: string[] }> } | null {
  const seen = new Set<string>();
  const valid = picks.filter((pick) => defs[pick.key] && !NOT_PLAN_SKILLS.has(pick.key) && !seen.has(pick.key) && seen.add(pick.key)).slice(0, MAX_PLAN_SKILLS);
  if (valid.length < 2) return null;
  const keys = valid.map((pick) => pick.key);
  const order = planWaves(keys).flat();
  return {
    type: 'plan',
    summary: summary.trim().slice(0, 240) || 'A coordinated plan from your marketing team.',
    agents: order.map((key) => {
      const def = defs[key];
      const pick = valid.find((entry) => entry.key === key)!;
      return {
        key,
        name: def.name,
        icon: def.icon,
        color: def.color,
        task: String(pick.task ?? '').trim().slice(0, 300) || `Advise on this as the ${def.role}.`,
        after: buildsOn(key, keys),
      };
    }),
  };
}
