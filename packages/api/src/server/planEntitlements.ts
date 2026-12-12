import type { Pool, PoolClient } from 'pg';
import { getEffectivePlan } from '../user-auth.ts';
import { CreditError, transaction } from './creditAccounting.ts';

export const DEFAULT_ENTITLEMENTS: Record<string, { posts: number | null; seats: number }> = {
  free:{ posts:10,seats:1 },starter:{ posts:60,seats:1 },growth:{ posts:250,seats:5 },
  pro:{ posts:null,seats:3 },agency:{ posts:null,seats:10 },
};

export async function planEntitlements(client: Pool | PoolClient, userId: string) {
  const effective = await getEffectivePlan(userId, client.query.bind(client));
  const defaults = DEFAULT_ENTITLEMENTS[effective.tier];
  if (effective.source === 'dakyx') return defaults;
  const row = (await client.query(`SELECT p.name,p.post_limit,p.user_limit FROM subscriptions s JOIN pricing_plans p ON p.id=s.plan_id
    WHERE s.user_id=$1 AND s.status IN ('active','trialing') AND (s.current_period_end IS NULL OR s.current_period_end>NOW())`, [userId])).rows[0];
  return { posts:row?.post_limit ?? defaults.posts,seats:row?.user_limit ?? (/scale/i.test(row?.name || '') ? 15 : defaults.seats) };
}

/** Seat admission is serialized on the billing owner, across all owned organizations. */
export async function acceptOrganizationInvitation(pool: Pool, userId: string, token: string) {
  return transaction(pool, async client => {
    const target = (await client.query('SELECT o.owner_id FROM organization_invitations i JOIN organizations o ON o.id=i.org_id WHERE i.token=$1', [token])).rows[0];
    if (!target) throw new CreditError('Invitation not found',404);
    await client.query('SELECT id FROM users WHERE id=$1 FOR UPDATE', [target.owner_id]);
    const inv = (await client.query('SELECT * FROM organization_invitations WHERE token=$1 FOR UPDATE', [token])).rows[0];
    if (!inv || inv.accepted_at) throw new CreditError('Invitation already accepted',409);
    if (new Date(inv.expires_at).getTime()<=Date.now()) throw new CreditError('Invitation expired',410);
    const user = (await client.query('SELECT email FROM users WHERE id=$1', [userId])).rows[0];
    if (!user || user.email.toLowerCase()!==inv.email.toLowerCase()) throw new CreditError('Invitation does not belong to this account',403);
    const limits = await planEntitlements(client, target.owner_id);
    const alreadyMember = (await client.query(`SELECT 1 FROM organization_memberships m JOIN organizations o ON o.id=m.org_id
      WHERE o.owner_id=$1 AND m.user_id=$2 LIMIT 1`, [target.owner_id,userId])).rows.length>0;
    const { rows } = await client.query(`SELECT COUNT(DISTINCT m.user_id)::int AS count FROM organization_memberships m
      JOIN organizations o ON o.id=m.org_id WHERE o.owner_id=$1`, [target.owner_id]);
    if (!alreadyMember && rows[0].count>=limits.seats) throw new CreditError('The organization owner has reached the team seat limit. Upgrade the plan before adding another member.',402);
    await client.query(`INSERT INTO organization_memberships(id,org_id,user_id,role) VALUES(gen_random_uuid()::text,$1,$2,$3)
      ON CONFLICT(org_id,user_id) DO NOTHING`, [inv.org_id,userId,inv.role]);
    await client.query('UPDATE organization_invitations SET accepted_at=NOW() WHERE token=$1',[token]);
  });
}
