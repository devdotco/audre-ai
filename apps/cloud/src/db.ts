// SPDX-License-Identifier: AGPL-3.0-only
/**
 * PostgreSQL, with every private table behind row level security. A query that forgets to say
 * whose data it wants gets nothing, instead of everyone's.
 */
import pg from 'pg'

/** Append only. Each entry runs once, in order. */
const MIGRATIONS = [`
  CREATE TABLE accounts (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), email text NOT NULL UNIQUE CHECK (email = lower(email)), password text NOT NULL,
    hours real NOT NULL DEFAULT 0 CHECK (hours >= 0), storage_gb real NOT NULL DEFAULT 1 CHECK (storage_gb >= 0), disabled boolean NOT NULL DEFAULT false, settings jsonb NOT NULL DEFAULT '{}', created_at timestamptz NOT NULL DEFAULT now());
  CREATE TABLE sessions (hash text PRIMARY KEY, account_id uuid NOT NULL REFERENCES accounts ON DELETE CASCADE, name text, created_at timestamptz NOT NULL DEFAULT now(), used_at timestamptz NOT NULL DEFAULT now(), expires_at timestamptz NOT NULL);
  CREATE INDEX sessions_account ON sessions (account_id);
  CREATE TABLE links (hash text PRIMARY KEY, kind text NOT NULL CHECK (kind IN ('invite','reset')), account_id uuid REFERENCES accounts ON DELETE CASCADE, email text, hours real, storage_gb real, expires_at timestamptz NOT NULL);
  CREATE TABLE attempts (key text PRIMARY KEY, count integer NOT NULL, resets_at timestamptz NOT NULL);
  -- Files to delete. Written together with the row deletions, so a crash cannot leave private files behind.
  CREATE TABLE deletions (prefix text PRIMARY KEY, created_at timestamptz NOT NULL DEFAULT now());

  CREATE TABLE documents (account_id uuid NOT NULL REFERENCES accounts ON DELETE CASCADE, id uuid NOT NULL, revision text NOT NULL, file_hash text NOT NULL, title text NOT NULL, author text NOT NULL, language text NOT NULL,
    source_name text NOT NULL, source_url text, cover text, sentence_count integer NOT NULL, character_count integer NOT NULL, bytes bigint NOT NULL, tags text[] NOT NULL DEFAULT '{}', position integer NOT NULL DEFAULT 0, position_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now(), opened_at timestamptz, PRIMARY KEY (account_id, id), UNIQUE (account_id, revision), UNIQUE (account_id, file_hash));
  CREATE TABLE assets (account_id uuid NOT NULL, document_id uuid NOT NULL, name text NOT NULL, mime text NOT NULL, PRIMARY KEY (account_id, document_id, name), FOREIGN KEY (account_id, document_id) REFERENCES documents ON DELETE CASCADE);
  CREATE TABLE annotations (account_id uuid NOT NULL, document_id uuid NOT NULL, id uuid NOT NULL, kind text NOT NULL CHECK (kind IN ('bookmark','highlight')), sentence integer NOT NULL, end_sentence integer NOT NULL, note text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (account_id, id), FOREIGN KEY (account_id, document_id) REFERENCES documents ON DELETE CASCADE);
  CREATE INDEX annotations_document ON annotations (account_id, document_id, sentence);
  CREATE TABLE audio (account_id uuid NOT NULL, document_id uuid NOT NULL, key text NOT NULL, bytes integer NOT NULL, used_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (account_id, document_id, key), FOREIGN KEY (account_id, document_id) REFERENCES documents ON DELETE CASCADE);
  -- One row for each piece of speech made in a month. The key covers text, voice and versions, so the same speech counts once.
  CREATE TABLE ledger (account_id uuid NOT NULL REFERENCES accounts ON DELETE CASCADE, month text NOT NULL, key text NOT NULL, ms integer NOT NULL CHECK (ms >= 0), characters integer NOT NULL, state text NOT NULL CHECK (state IN ('held','used')), at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (account_id, month, key));
  CREATE TABLE jobs (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), account_id uuid NOT NULL REFERENCES accounts ON DELETE CASCADE, document_id uuid, kind text NOT NULL CHECK (kind IN ('speech','import','export','backup','restore')), same text,
    input jsonb NOT NULL, result jsonb, error jsonb, status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','running','done','failed','cancelled')), done integer NOT NULL DEFAULT 0, total integer NOT NULL DEFAULT 0, bytes bigint NOT NULL DEFAULT 0,
    attempts integer NOT NULL DEFAULT 0, run_after timestamptz NOT NULL DEFAULT now(), locked_until timestamptz, created_at timestamptz NOT NULL DEFAULT now(), FOREIGN KEY (account_id, document_id) REFERENCES documents ON DELETE CASCADE);
  CREATE UNIQUE INDEX jobs_same ON jobs (account_id, kind, same) WHERE status IN ('queued','running');
  CREATE INDEX jobs_waiting ON jobs (kind, created_at) WHERE status IN ('queued','running');
  DO $$ DECLARE t text; BEGIN
    FOREACH t IN ARRAY ARRAY['documents','assets','annotations','audio','ledger','jobs'] LOOP
      EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t); EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
      EXECUTE format('CREATE POLICY own ON %I USING (account_id = nullif(current_setting(''audre.account'', true), '''')::uuid)', t);
    END LOOP;
    -- The worker and the operator's totals look across accounts, but only at these two tables.
    CREATE POLICY system ON jobs USING (current_setting('audre.system', true) = 'on'); CREATE POLICY system ON ledger USING (current_setting('audre.system', true) = 'on');
  END $$;
`, `
  ALTER TABLE accounts ADD totp text, ADD totp_pending text, ADD totp_step bigint NOT NULL DEFAULT 0, ADD recovery text[] NOT NULL DEFAULT '{}';
`, `
  ALTER TABLE documents ADD details_at timestamptz; ALTER TABLE annotations ADD updated_at timestamptz;
  CREATE TABLE removed_notes (account_id uuid NOT NULL, document_id uuid NOT NULL, id uuid NOT NULL, kind text NOT NULL, removed_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (account_id, document_id, id), FOREIGN KEY (account_id, document_id) REFERENCES documents ON DELETE CASCADE);
  ALTER TABLE removed_notes ENABLE ROW LEVEL SECURITY; ALTER TABLE removed_notes FORCE ROW LEVEL SECURITY;
  CREATE POLICY own ON removed_notes USING (account_id = nullif(current_setting('audre.account', true), '')::uuid);
`, `
  ALTER TABLE links DROP CONSTRAINT links_kind_check, ADD CHECK (kind IN ('invite','reset','email'));
  ALTER TABLE accounts ADD terms text, ADD terms_at timestamptz;
`, `
  ALTER TABLE documents ADD folder text NOT NULL DEFAULT '';
`, `
  ALTER TABLE accounts ADD admin boolean NOT NULL DEFAULT false;
  CREATE TABLE admin_log (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, at timestamptz NOT NULL DEFAULT now(), admin_id uuid REFERENCES accounts ON DELETE SET NULL, action text NOT NULL, target_id uuid REFERENCES accounts ON DELETE SET NULL, detail text NOT NULL DEFAULT '');
`, `
  ALTER TABLE jobs DROP CONSTRAINT jobs_kind_check, ADD CONSTRAINT jobs_kind_check CHECK (kind IN ('speech','import','scan','export','backup','restore'));
  CREATE TABLE scan_pages (account_id uuid NOT NULL REFERENCES accounts ON DELETE CASCADE, month text NOT NULL, job uuid NOT NULL, pages integer NOT NULL CHECK (pages >= 0), PRIMARY KEY (account_id, month, job));
  ALTER TABLE scan_pages ENABLE ROW LEVEL SECURITY; ALTER TABLE scan_pages FORCE ROW LEVEL SECURITY;
  CREATE POLICY own ON scan_pages USING (account_id = nullif(current_setting('audre.account', true), '')::uuid);
`, `
  ALTER TABLE jobs DROP CONSTRAINT jobs_kind_check, ADD CONSTRAINT jobs_kind_check CHECK (kind IN ('speech','say','import','scan','export','backup','restore','notify'));
  CREATE TABLE hooks (account_id uuid NOT NULL REFERENCES accounts ON DELETE CASCADE, id uuid NOT NULL, url text NOT NULL, secret text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), last_status integer, last_at timestamptz, PRIMARY KEY (account_id, id));
  ALTER TABLE hooks ENABLE ROW LEVEL SECURITY; ALTER TABLE hooks FORCE ROW LEVEL SECURITY;
  CREATE POLICY own ON hooks USING (account_id = nullif(current_setting('audre.account', true), '')::uuid);
`, `
  -- Like sessions, passkeys are looked up before anyone is signed in, so they stand beside the accounts.
  CREATE TABLE passkeys (id text PRIMARY KEY, account_id uuid NOT NULL REFERENCES accounts ON DELETE CASCADE, public_key bytea NOT NULL, counter bigint NOT NULL, transports text[] NOT NULL, name text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), used_at timestamptz);
  CREATE INDEX passkeys_account ON passkeys (account_id);
  CREATE TABLE challenges (challenge text PRIMARY KEY, account_id uuid REFERENCES accounts ON DELETE CASCADE, expires_at timestamptz NOT NULL);
  ALTER TABLE sessions ADD passkey boolean NOT NULL DEFAULT false;
  CREATE TABLE services (account_id uuid NOT NULL REFERENCES accounts ON DELETE CASCADE, id text NOT NULL, config jsonb NOT NULL, key text, created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (account_id, id));
  -- Stays when a service is removed, so connecting it again does not start the month over.
  CREATE TABLE service_use (account_id uuid NOT NULL REFERENCES accounts ON DELETE CASCADE, id text NOT NULL, month text NOT NULL, characters bigint NOT NULL, PRIMARY KEY (account_id, id, month));
  DO $$ DECLARE t text; BEGIN
    FOREACH t IN ARRAY ARRAY['services','service_use'] LOOP
      EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t); EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
      EXECUTE format('CREATE POLICY own ON %I USING (account_id = nullif(current_setting(''audre.account'', true), '''')::uuid)', t);
    END LOOP;
  END $$;
`, `
  -- Totals of the whole service for each day. Nothing in them belongs to an account.
  CREATE TABLE daily (day date NOT NULL, name text NOT NULL, n bigint NOT NULL, PRIMARY KEY (day, name));
`, `
  -- Whether a session began with a code or a passkey belongs to the session. Before this, any session of an account with two-step sign-in counted, so those end once.
  -- Deleted folders are cleared twice, the second time an hour later.
  ALTER TABLE deletions ADD COLUMN again boolean NOT NULL DEFAULT false;
  ALTER TABLE sessions RENAME passkey TO strong;
  DELETE FROM sessions s USING accounts a WHERE a.id = s.account_id AND a.totp IS NOT NULL AND s.name IS NULL AND NOT s.strong;
`, `
  -- A key for an assistant reads books at one address, and opens nothing else.
  ALTER TABLE sessions ADD COLUMN reading boolean NOT NULL DEFAULT false;
`, `
  -- Assistants a person let in on our own page. Like sessions, they are looked up before anyone is known, so they stand beside the accounts. Only hashes of codes and passes are kept.
  CREATE TABLE clients (id text PRIMARY KEY, name text NOT NULL, redirects text[] NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), used_at timestamptz NOT NULL DEFAULT now());
  CREATE TABLE connections (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), account_id uuid NOT NULL REFERENCES accounts ON DELETE CASCADE, client text NOT NULL, name text NOT NULL, host text NOT NULL, redirect text NOT NULL, challenge text NOT NULL,
    code text NOT NULL UNIQUE, code_until timestamptz NOT NULL, started boolean NOT NULL DEFAULT false, created_at timestamptz NOT NULL DEFAULT now(), used_at timestamptz NOT NULL DEFAULT now());
  CREATE INDEX connections_account ON connections (account_id); CREATE INDEX connections_client ON connections (client);
  CREATE TABLE passes (hash text PRIMARY KEY, connection_id uuid NOT NULL REFERENCES connections ON DELETE CASCADE, refresh boolean NOT NULL, expires_at timestamptz NOT NULL, spent_at timestamptz);
  CREATE INDEX passes_connection ON passes (connection_id);
`, `
  -- What happened to an account, for its owner to see, and marks of the browsers that opened it. Neither holds an internet address.
  ALTER TABLE sessions ADD COLUMN device text NOT NULL DEFAULT '';
  CREATE TABLE activity (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, account_id uuid NOT NULL REFERENCES accounts ON DELETE CASCADE, at timestamptz NOT NULL DEFAULT now(), kind text NOT NULL, device text NOT NULL, detail text NOT NULL);
  CREATE INDEX activity_account ON activity (account_id, at DESC); CREATE INDEX activity_at ON activity (at);
  CREATE TABLE devices (account_id uuid NOT NULL REFERENCES accounts ON DELETE CASCADE, mark text NOT NULL, seen_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (account_id, mark));
  CREATE INDEX devices_seen ON devices (seen_at);
  DO $$ DECLARE t text; BEGIN
    FOREACH t IN ARRAY ARRAY['activity','devices'] LOOP
      EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t); EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
      EXECUTE format('CREATE POLICY own ON %I USING (account_id = nullif(current_setting(''audre.account'', true), '''')::uuid)', t);
      -- The worker clears old rows of every account.
      EXECUTE format('CREATE POLICY system ON %I USING (current_setting(''audre.system'', true) = ''on'')', t);
    END LOOP;
  END $$;
`, `
  -- Set by the operator after a complaint. The book stays, in case it is allowed again, but nothing can see it unless it asks for blocked ones.
  ALTER TABLE documents ADD blocked_at timestamptz;
  DROP POLICY own ON documents;
  CREATE POLICY own ON documents USING (account_id = nullif(current_setting('audre.account', true), '')::uuid AND (blocked_at IS NULL OR current_setting('audre.blocked', true) = 'on'));
`, `
  ALTER TABLE documents ADD reading smallint NOT NULL DEFAULT 1;
`]

export type Query = pg.PoolClient
const LOCK = 7_283_001
export class Database {
  readonly pool: pg.Pool; readonly #url: string
  constructor(url: string, max = 20) { this.#url = url; this.pool = new pg.Pool({ connectionString: url, max, statement_timeout: 30_000, idle_in_transaction_session_timeout: 60_000 }); this.pool.on('error', e => console.error(`[audre] database connection lost: ${e.message}`)) }

  async migrate(): Promise<void> {
    const c = await this.pool.connect()
    try {
      const { rows: [me] } = await c.query('SELECT rolsuper OR rolbypassrls AS powerful FROM pg_roles WHERE rolname = current_user')
      if (me.powerful) throw new Error('This database user skips row level security, so accounts would not be kept apart. Use an ordinary user.')
      await c.query('SELECT pg_advisory_lock($1)', [LOCK]); await c.query('CREATE TABLE IF NOT EXISTS migrations (version integer PRIMARY KEY)')
      const { rows: [{ at }] } = await c.query('SELECT coalesce(max(version), 0) AS at FROM migrations')
      if (at > MIGRATIONS.length) throw new Error('This database was made by a newer version of Audre.')
      for (let v = at; v < MIGRATIONS.length; v++) { await c.query('BEGIN'); try { await c.query(MIGRATIONS[v]!); await c.query('INSERT INTO migrations VALUES ($1)', [v + 1]); await c.query('COMMIT') } catch (e) { await c.query('ROLLBACK'); throw e } }
    } finally { await c.query('SELECT pg_advisory_unlock_all()').catch(() => {}); c.release() }
  }
  async #within<T>(setting: 'audre.account' | 'audre.system', value: string, work: (q: Query) => Promise<T>): Promise<T> {
    const c = await this.pool.connect(); let broken: Error | undefined
    try {
      await c.query('BEGIN'); await c.query('SELECT set_config($1, $2, true)', [setting, value])
      const result = await work(c); await c.query('COMMIT'); return result
    } catch (e) { await c.query('ROLLBACK').catch((x: Error) => { broken = x }); throw e } finally { c.release(broken) }
  }
  /** One transaction that can only see this account's rows. */
  as<T>(account: string, work: (q: Query) => Promise<T>): Promise<T> { return this.#within('audre.account', account, work) }
  /** One transaction over all jobs, usage and sign-in records. It still cannot see books, notes or audio. */
  system<T>(work: (q: Query) => Promise<T>): Promise<T> { return this.#within('audre.system', 'on', work) }
  /** Calls back whenever a job changes. Reconnects by itself; callers also check on a timer. */
  listen(heard: (id: string) => void): () => Promise<void> {
    let client: pg.Client | undefined, closed = false
    const connect = async () => { while (!closed) { const c = new pg.Client({ connectionString: this.#url }); try { await c.connect(); c.on('notification', n => heard(n.payload ?? '')); c.on('error', () => { if (client === c) { client = undefined; void connect() } }); await c.query('LISTEN audre_jobs'); client = c; if (closed) await c.end(); return } catch { await c.end().catch(() => {}); await new Promise(r => setTimeout(r, 2000)) } } }
    const ready = connect(); return async () => { closed = true; await ready; const c = client; client = undefined; await c?.end().catch(() => {}) }
  }
  close(): Promise<void> { return this.pool.end() }
}
