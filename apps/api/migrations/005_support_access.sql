-- R01 R16 R17 Acceso excepcional de soporte: dos aprobaciones de custodios, motivo, acciones,
-- expediente y caducidad (P10: máximo 24 horas). No es un perfil global: concede solo una
-- concesión acotada al expediente que vence sola.
ALTER TABLE users ADD COLUMN custodian boolean NOT NULL DEFAULT false;
CREATE TABLE support_access_requests(id uuid PRIMARY KEY, firm_id uuid NOT NULL, case_id uuid NOT NULL, user_id uuid NOT NULL, requested_by uuid NOT NULL, actions text[] NOT NULL CHECK(cardinality(actions)>0 AND NOT actions && ARRAY['economic','manage_access','delete_document']), reason text NOT NULL CHECK(length(trim(reason))>=5), valid_until timestamptz NOT NULL, status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','active','rejected','revoked','expired')), grant_id uuid REFERENCES case_grants, created_at timestamptz NOT NULL DEFAULT now(), version integer NOT NULL DEFAULT 1, CHECK(valid_until>created_at AND valid_until<=created_at+interval '24 hours'), CHECK(user_id<>requested_by), UNIQUE(id,firm_id), FOREIGN KEY(case_id,firm_id) REFERENCES cases(id,firm_id), FOREIGN KEY(user_id,firm_id) REFERENCES users(id,firm_id), FOREIGN KEY(requested_by,firm_id) REFERENCES users(id,firm_id));
CREATE TABLE support_access_approvals(id uuid PRIMARY KEY, firm_id uuid NOT NULL, request_id uuid NOT NULL, approver_id uuid NOT NULL, person_id uuid NOT NULL, decision text NOT NULL CHECK(decision IN ('approve','reject')), reason text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(request_id,person_id), FOREIGN KEY(request_id,firm_id) REFERENCES support_access_requests(id,firm_id), FOREIGN KEY(approver_id,firm_id) REFERENCES users(id,firm_id));
CREATE INDEX support_access_case ON support_access_requests(firm_id,case_id);

-- Mismo endurecimiento que 002_supabase_hardening.sql: ningún rol de navegador recibe privilegios SQL.
DO $$
DECLARE relation_name text;
BEGIN
 FOREACH relation_name IN ARRAY ARRAY['support_access_requests','support_access_approvals']
 LOOP
  EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',relation_name);
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='anon') THEN
   EXECUTE format('REVOKE ALL ON TABLE public.%I FROM anon',relation_name);
  END IF;
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN
   EXECUTE format('REVOKE ALL ON TABLE public.%I FROM authenticated',relation_name);
  END IF;
 END LOOP;
END $$;
