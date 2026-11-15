import { logger } from '../logger.ts';

// ─────────────────────────────────────────────────────────────────────────────
// The growth plan for one account: what the account is trying to reach, the
// number that says whether it is getting there, and the content groups — the
// recurring series the account is known for (a weekly format, a named
// segment) — that every plan of posts is built around.
//
// The assistant writes this itself (set_growth_plan) and reads it on every
// turn, so the work pulls in one direction from one conversation to the next.
// The account's rules live with the user's preferences (remember_preference),
// where the user can already see and delete them.
// ─────────────────────────────────────────────────────────────────────────────

type Query = (sql: string, params?: unknown[]) => Promise<{ rows: any[] }>;

export const MAX_GROUPS = 8;

export interface ContentGroup {
  name: string;
  /** What the group is for: who it reaches and what it should make them do. */
  purpose: string;
  /** The format it usually takes: reel, carousel, single image, text. */
  format: string;
  /** How often it runs, e.g. "every Monday", "twice a week". */
  cadence: string;
  platforms: string[];
}

export interface GrowthPlan {
  /** The outcome the account is working toward, in one sentence. */
  goal: string;
  /** The number that measures it: followers, enquiries, bookings, sales… */
  metric: string;
  /** Where that number should be, e.g. "5,000 followers". */
  target: string;
  /** By when, as the user said it. */
  deadline: string;
  groups: ContentGroup[];
}

export const EMPTY_PLAN: GrowthPlan = { goal: '', metric: '', target: '', deadline: '', groups: [] };

const clean = (value: unknown, max: number): string => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

function cleanGroup(raw: any): ContentGroup | null {
  const name = clean(raw?.name ?? raw?.title, 60);
  if (!name) return null;
  return {
    name,
    purpose: clean(raw?.purpose ?? raw?.why, 240),
    format: clean(raw?.format, 60),
    cadence: clean(raw?.cadence ?? raw?.frequency, 60),
    platforms: (Array.isArray(raw?.platforms) ? raw.platforms : []).map((p: unknown) => clean(p, 20).toLowerCase()).filter(Boolean).slice(0, 8),
  };
}

export function normalizePlan(raw: any): GrowthPlan {
  const groups: ContentGroup[] = [];
  for (const g of Array.isArray(raw?.groups) ? raw.groups : []) {
    const group = cleanGroup(g);
    if (group && !groups.some((x) => x.name.toLowerCase() === group.name.toLowerCase())) groups.push(group);
    if (groups.length >= MAX_GROUPS) break;
  }
  return {
    goal: clean(raw?.goal, 300),
    metric: clean(raw?.metric, 80),
    target: clean(raw?.target, 120),
    deadline: clean(raw?.deadline, 80),
    groups,
  };
}

/**
 * A change laid over the saved plan. A field that is not given is kept; a
 * group is replaced by one of the same name, added when new, and dropped when
 * named in remove_groups. The oldest groups give way past MAX_GROUPS.
 */
export function mergePlan(current: GrowthPlan, patch: any): GrowthPlan {
  const next: GrowthPlan = { ...current, groups: [...current.groups] };
  for (const field of ['goal', 'metric', 'target', 'deadline'] as const) {
    if (patch?.[field] !== undefined && patch?.[field] !== null) next[field] = normalizePlan({ [field]: patch[field] })[field];
  }
  const drop = new Set((Array.isArray(patch?.remove_groups) ? patch.remove_groups : []).map((n: unknown) => clean(n, 60).toLowerCase()));
  next.groups = next.groups.filter((g) => !drop.has(g.name.toLowerCase()));
  for (const raw of Array.isArray(patch?.groups) ? patch.groups : []) {
    const group = cleanGroup(raw);
    if (!group) continue;
    const at = next.groups.findIndex((g) => g.name.toLowerCase() === group.name.toLowerCase());
    // The saved name keeps its spelling; only the fields the change gives are replaced.
    if (at >= 0) next.groups[at] = { ...next.groups[at], ...Object.fromEntries(Object.entries(group).filter(([k, v]) => k !== 'name' && (Array.isArray(v) ? v.length : v))) } as ContentGroup;
    else next.groups.push(group);
  }
  if (next.groups.length > MAX_GROUPS) next.groups = next.groups.slice(-MAX_GROUPS);
  return next;
}

export function planIsEmpty(plan: GrowthPlan): boolean {
  return !plan.goal && !plan.groups.length;
}

/** The plan as the model reads it on every turn. */
export function growthPlanBlock(plan: GrowthPlan): string {
  if (planIsEmpty(plan)) {
    return '## THE ACCOUNT\'S GROWTH PLAN\nNone yet. Before the next piece of work is finished, settle the goal with the user (one question, options from their business) and save it with set_growth_plan, along with the content groups you will run.';
  }
  const lines = ['## THE ACCOUNT\'S GROWTH PLAN (you wrote this — work to it, and update it with set_growth_plan when it changes)'];
  if (plan.goal) lines.push(`Goal: ${plan.goal}`);
  if (plan.metric || plan.target) lines.push(`Measured by: ${[plan.metric, plan.target && `target ${plan.target}`, plan.deadline && `by ${plan.deadline}`].filter(Boolean).join(', ')}`);
  if (plan.groups.length) {
    lines.push('Content groups (the recurring series this account runs — plan posts and videos into these):');
    for (const g of plan.groups) {
      lines.push(`- ${g.name}${g.format ? ` [${g.format}]` : ''}${g.cadence ? `, ${g.cadence}` : ''}${g.platforms.length ? `, on ${g.platforms.join('/')}` : ''}${g.purpose ? ` — ${g.purpose}` : ''}`);
    }
  } else {
    lines.push('No content groups yet: propose two to four recurring series for this business and save them with set_growth_plan.');
  }
  return lines.join('\n');
}

/** The plan as the post planner and writer read it: data to build from, with no instructions to the chat. */
export function growthPlanForPlanner(plan: GrowthPlan): string {
  if (planIsEmpty(plan)) return '';
  const lines: string[] = [];
  if (plan.goal) lines.push(`The account's goal: ${plan.goal}${plan.target ? ` (target ${plan.target}${plan.deadline ? ` by ${plan.deadline}` : ''})` : ''}. Every post should move toward it.`);
  if (plan.groups.length) {
    lines.push('The account\'s content groups — put each post in the one it fits, in that group\'s format, and keep its cadence:');
    for (const g of plan.groups) lines.push(`- ${g.name}${g.format ? ` [${g.format}]` : ''}${g.cadence ? `, ${g.cadence}` : ''}${g.purpose ? ` — ${g.purpose}` : ''}`);
  }
  return lines.join('\n');
}

let ensured: Promise<void> | null = null;

export function ensureGrowthPlanTable(query: Query): Promise<void> {
  ensured ??= query(`
    CREATE TABLE IF NOT EXISTS account_growth_plans (
      user_id TEXT PRIMARY KEY,
      plan JSONB NOT NULL DEFAULT '{}'::jsonb,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`).then(() => undefined).catch((err) => { ensured = null; throw err; });
  return ensured;
}

/** The saved plan; an empty one when there is none or it cannot be read. */
export async function getGrowthPlan(query: Query, userId: string | null | undefined): Promise<GrowthPlan> {
  if (!userId) return EMPTY_PLAN;
  try {
    await ensureGrowthPlanTable(query);
    const { rows } = await query(`SELECT plan FROM account_growth_plans WHERE user_id=$1`, [userId]);
    return rows[0] ? normalizePlan(rows[0].plan) : EMPTY_PLAN;
  } catch (err) {
    logger.warn({ err: err instanceof Error ? err.message : err }, 'growth_plan_read_failed');
    return EMPTY_PLAN;
  }
}

/** Lays a change over the saved plan and stores the result. Throws when it cannot be saved. */
export async function saveGrowthPlan(query: Query, userId: string, patch: any): Promise<GrowthPlan> {
  await ensureGrowthPlanTable(query);
  const next = mergePlan(await getGrowthPlan(query, userId), patch);
  await query(
    `INSERT INTO account_growth_plans (user_id, plan, updated_at) VALUES ($1, $2, NOW())
     ON CONFLICT (user_id) DO UPDATE SET plan = EXCLUDED.plan, updated_at = NOW()`,
    [userId, JSON.stringify(next)],
  );
  return next;
}
