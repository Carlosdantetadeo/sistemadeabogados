-- Conector MCP de solo lectura para Claude (D07 aprobada por el usuario el 2026-12-15: lectura, búsquedas y resúmenes; sin finanzas ni cambios).
-- OAuth 2.1 con PKCE: aplicaciones registradas, solicitudes de autorización aprobadas en la app con la sesión MFA y tokens guardados solo como hash.
CREATE TABLE oauth_clients(id text PRIMARY KEY, name text NOT NULL, redirect_uris text[] NOT NULL CHECK(cardinality(redirect_uris) BETWEEN 1 AND 10), created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE oauth_requests(id uuid PRIMARY KEY, client_id text NOT NULL REFERENCES oauth_clients, redirect_uri text NOT NULL, code_challenge text NOT NULL, state text, scope text NOT NULL, resource text, expires_at timestamptz NOT NULL, firm_id uuid, user_id uuid, decision text CHECK(decision IN ('approved','denied')), decided_at timestamptz, code_hash text UNIQUE, code_expires_at timestamptz, used_at timestamptz, created_at timestamptz NOT NULL DEFAULT now(), FOREIGN KEY(user_id,firm_id) REFERENCES users(id,firm_id));
CREATE TABLE oauth_tokens(id uuid PRIMARY KEY, firm_id uuid NOT NULL, user_id uuid NOT NULL, client_id text NOT NULL REFERENCES oauth_clients, scope text NOT NULL, session_version integer NOT NULL, access_hash text NOT NULL UNIQUE, access_expires_at timestamptz NOT NULL, refresh_hash text UNIQUE, refresh_expires_at timestamptz, created_at timestamptz NOT NULL DEFAULT now(), last_used_at timestamptz, revoked_at timestamptz, FOREIGN KEY(user_id,firm_id) REFERENCES users(id,firm_id));
CREATE INDEX oauth_tokens_user ON oauth_tokens(firm_id,user_id) WHERE revoked_at IS NULL;
DO $$
DECLARE relation_name text;
BEGIN
 FOREACH relation_name IN ARRAY ARRAY['oauth_clients','oauth_requests','oauth_tokens']
 LOOP
  EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',relation_name);
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='anon') THEN EXECUTE format('REVOKE ALL ON TABLE public.%I FROM anon',relation_name); END IF;
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN EXECUTE format('REVOKE ALL ON TABLE public.%I FROM authenticated',relation_name); END IF;
 END LOOP;
END $$;
