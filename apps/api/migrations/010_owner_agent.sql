-- Agente de voz del propietario (D10 aprobada por el usuario el 2026-12-29): solo superadmin y gerencia;
-- informa todo el CRM en solo lectura, finanzas incluidas. Registro de preguntas SIN cifras (números largos tapados,
-- borrado a los 90 días) y modelo elegido por estudio, que la API lee en cada pregunta.
CREATE TABLE agent_queries(
 id uuid PRIMARY KEY, firm_id uuid NOT NULL, user_id uuid NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 question text NOT NULL CHECK(length(question)<=500), by_voice boolean NOT NULL DEFAULT false,
 result text NOT NULL CHECK(result IN ('answer','error')),
 tools text[] NOT NULL DEFAULT '{}', mode text NOT NULL CHECK(mode IN ('ia','sin_ia')), model text,
 ms integer, steps integer, input_tokens integer, output_tokens integer, cache_read_tokens integer, cache_write_tokens integer, cost_usd numeric(10,6),
 rating smallint CHECK(rating IN (-1,1)), comment text CHECK(length(comment)<=500),
 FOREIGN KEY(user_id,firm_id) REFERENCES users(id,firm_id));
CREATE INDEX agent_queries_firm ON agent_queries(firm_id,created_at DESC);
CREATE TABLE agent_config(
 firm_id uuid PRIMARY KEY REFERENCES firms,
 model text NOT NULL DEFAULT 'claude-haiku-5-5' CHECK(model IN ('sin_ia','claude-haiku-5-5','claude-sonnet-5-5','claude-opus-5-5')),
 updated_at timestamptz NOT NULL DEFAULT now(), updated_by uuid);
DO $$
DECLARE relation_name text;
BEGIN
 FOREACH relation_name IN ARRAY ARRAY['agent_queries','agent_config']
 LOOP
  EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',relation_name);
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='anon') THEN EXECUTE format('REVOKE ALL ON TABLE public.%I FROM anon',relation_name); END IF;
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN EXECUTE format('REVOKE ALL ON TABLE public.%I FROM authenticated',relation_name); END IF;
 END LOOP;
END $$;
