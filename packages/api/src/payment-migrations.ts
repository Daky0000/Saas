import { runCreditMigrations } from './credit-migrations.ts';
import type { Pool } from 'pg';
import { createHash } from 'node:crypto';

export async function runPaymentMigrations(pool: Pool) {
  const client = await pool.connect();
  try {
    await client.query('SELECT pg_advisory_lock(18473022)');
    await runPaymentMigrationsUnlocked(client as unknown as Pool);
    const version = '2026.12.11-audit-corrections-v1';
    await client.query('INSERT INTO schema_migrations(version,checksum) VALUES($1,$2) ON CONFLICT(version) DO NOTHING',
      [version,createHash('sha256').update(version).digest('hex')]);
  } finally {
    await client.query('SELECT pg_advisory_unlock(18473022)');
    client.release();
  }
}

async function runPaymentMigrationsUnlocked(pool: Pool) {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS paystack_orders (
      reference TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      mode TEXT NOT NULL CHECK(mode IN ('test','live')),kind TEXT NOT NULL CHECK(kind IN ('plan','credits')),
      plan_id TEXT REFERENCES pricing_plans(id),pack_id TEXT,credits INTEGER NOT NULL DEFAULT 0,
      amount_subunits INTEGER NOT NULL CHECK(amount_subunits>0),currency TEXT NOT NULL,billing_period TEXT,
      customer_email TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'pending',checkout_url TEXT,
      provider_transaction_id TEXT,paid_at TIMESTAMPTZ,fulfilled_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE UNIQUE INDEX IF NOT EXISTS paystack_orders_provider_id ON paystack_orders(mode,provider_transaction_id) WHERE provider_transaction_id IS NOT NULL;
    CREATE INDEX IF NOT EXISTS paystack_orders_user_idx ON paystack_orders(user_id,created_at DESC);
    ALTER TABLE subscriptions ADD COLUMN IF NOT EXISTS payment_reference TEXT;
    ALTER TABLE paystack_orders ADD COLUMN IF NOT EXISTS previous_subscription JSONB;
    ALTER TABLE subscriptions ADD COLUMN IF NOT EXISTS payment_reference TEXT;
    ALTER TABLE paystack_orders ADD COLUMN IF NOT EXISTS previous_subscription JSONB;
    CREATE TABLE IF NOT EXISTS paystack_sandbox_accounts (
      user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,plan_id TEXT REFERENCES pricing_plans(id),
      credits INTEGER NOT NULL DEFAULT 0,current_period_end TIMESTAMPTZ
    );
    ALTER TABLE paystack_sandbox_accounts ADD COLUMN IF NOT EXISTS payment_reference TEXT;
    ALTER TABLE billing_invoices ADD COLUMN IF NOT EXISTS paystack_reference TEXT;
    CREATE UNIQUE INDEX IF NOT EXISTS billing_invoices_paystack_reference ON billing_invoices(paystack_reference) WHERE paystack_reference IS NOT NULL;
    ALTER TABLE user_credits ADD COLUMN IF NOT EXISTS purchased_credits INTEGER NOT NULL DEFAULT 0;
    CREATE TABLE IF NOT EXISTS request_idempotency (
      scope TEXT NOT NULL,key TEXT NOT NULL,request_hash TEXT NOT NULL,status INTEGER,body JSONB,
      expires_at TIMESTAMPTZ NOT NULL DEFAULT NOW()+INTERVAL '24 hours',PRIMARY KEY(scope,key)
    );
    CREATE TABLE IF NOT EXISTS login_oauth_states (
      state TEXT PRIMARY KEY,provider TEXT NOT NULL,expires_at TIMESTAMPTZ NOT NULL
    );
    CREATE TABLE IF NOT EXISTS social_login_identities (
      provider TEXT NOT NULL,subject TEXT NOT NULL,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      PRIMARY KEY(provider,subject)
    );
    CREATE TABLE IF NOT EXISTS publication_outbox (
      id TEXT PRIMARY KEY,post_id TEXT NOT NULL REFERENCES blog_posts(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,payload JSONB NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',attempts INTEGER NOT NULL DEFAULT 0,
      run_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),distribution_enqueued BOOLEAN NOT NULL DEFAULT false,last_error TEXT
    );
    CREATE INDEX IF NOT EXISTS publication_outbox_due ON publication_outbox(status,run_at);
    CREATE TABLE IF NOT EXISTS webhook_outbox (
      id TEXT PRIMARY KEY,webhook_id TEXT NOT NULL REFERENCES outbound_webhooks(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,event_name TEXT NOT NULL,payload JSONB NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',attempts INTEGER NOT NULL DEFAULT 0,run_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),last_error TEXT
    );
    CREATE INDEX IF NOT EXISTS webhook_outbox_due ON webhook_outbox(status,run_at);
    CREATE TABLE IF NOT EXISTS campaign_email_jobs (
      id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      campaign_id TEXT NOT NULL REFERENCES mailing_campaigns(id) ON DELETE CASCADE,
      contact_id TEXT NOT NULL REFERENCES mailing_contacts(id) ON DELETE CASCADE,
      recipient TEXT NOT NULL,subject TEXT NOT NULL,html TEXT NOT NULL,unsubscribe_url TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',attempts INTEGER NOT NULL DEFAULT 0,
      run_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),provider_message_id TEXT,last_error TEXT,
      UNIQUE(campaign_id,contact_id)
    );
    CREATE INDEX IF NOT EXISTS campaign_email_jobs_due ON campaign_email_jobs(status,run_at);
  `);
  await runCreditMigrations(pool);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS publishing_quota_usage (
      id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      post_id TEXT,platform TEXT NOT NULL,period_start DATE NOT NULL,status TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS publishing_quota_usage_account ON publishing_quota_usage(user_id,period_start,status);
    INSERT INTO publishing_quota_usage(id,user_id,post_id,platform,period_start,status,created_at)
      SELECT 'legacy-'||l.id,l.user_id,l.post_id,l.platform,date_trunc('month',l.created_at)::date,'published',l.created_at
      FROM publishing_logs l WHERE l.status='published' AND l.created_at>=date_trunc('month',NOW())
      AND NOT EXISTS(SELECT 1 FROM publishing_quota_usage u WHERE u.user_id=l.user_id AND u.post_id=l.post_id
        AND u.platform=l.platform AND u.id NOT LIKE 'legacy-%')
      ON CONFLICT(id) DO NOTHING;
    CREATE TABLE IF NOT EXISTS scheduled_agent_executions (
      id UUID PRIMARY KEY,schedule_id UUID NOT NULL REFERENCES user_agent_schedules(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,agent_key TEXT NOT NULL,scheduled_for TIMESTAMPTZ NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',claim_token TEXT,last_error TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE(schedule_id,scheduled_for)
    );
    CREATE INDEX IF NOT EXISTS scheduled_agent_executions_due ON scheduled_agent_executions(status,scheduled_for);
  `);
}
