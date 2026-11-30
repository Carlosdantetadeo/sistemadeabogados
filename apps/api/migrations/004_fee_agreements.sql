-- R23 Honorarios y pagos de clientes: módulo separado del costo operativo del expediente (R07/R08).
CREATE TABLE fee_agreements(id uuid PRIMARY KEY, firm_id uuid NOT NULL, case_id uuid NOT NULL UNIQUE, currency text NOT NULL CHECK(currency ~ '^[A-Z]{3}$'), fixed_amount numeric(18,2), success_condition text, success_percentage numeric(18,4) CHECK(success_percentage IS NULL OR success_percentage>0), status text NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','agreed','closed')), created_by uuid NOT NULL, version integer NOT NULL DEFAULT 1, UNIQUE(id,firm_id), FOREIGN KEY(case_id,firm_id) REFERENCES cases(id,firm_id), FOREIGN KEY(created_by,firm_id) REFERENCES users(id,firm_id));
CREATE TABLE fee_installments(id uuid PRIMARY KEY, firm_id uuid NOT NULL, fee_agreement_id uuid NOT NULL, kind text NOT NULL CHECK(kind IN ('anticipo','cuota','bono_exito','otro')), due_on date, amount numeric(18,2) NOT NULL CHECK(amount>0), status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','partial','paid','overdue','cancelled')), notes text, registered_by uuid NOT NULL, approved_by uuid, version integer NOT NULL DEFAULT 1, CHECK(approved_by IS NULL OR approved_by<>registered_by), UNIQUE(id,firm_id), FOREIGN KEY(fee_agreement_id,firm_id) REFERENCES fee_agreements(id,firm_id), FOREIGN KEY(registered_by,firm_id) REFERENCES users(id,firm_id), FOREIGN KEY(approved_by,firm_id) REFERENCES users(id,firm_id));
CREATE TABLE fee_receipts(id uuid PRIMARY KEY, firm_id uuid NOT NULL, fee_agreement_id uuid NOT NULL, installment_id uuid, amount numeric(18,2) NOT NULL, currency text NOT NULL CHECK(currency ~ '^[A-Z]{3}$'), date date NOT NULL, reference text NOT NULL, reverses_id uuid UNIQUE, registered_by uuid NOT NULL, CHECK((amount>0 AND reverses_id IS NULL) OR (amount<0 AND reverses_id IS NOT NULL)), UNIQUE(id,firm_id), FOREIGN KEY(fee_agreement_id,firm_id) REFERENCES fee_agreements(id,firm_id), FOREIGN KEY(installment_id,firm_id) REFERENCES fee_installments(id,firm_id), FOREIGN KEY(reverses_id,firm_id) REFERENCES fee_receipts(id,firm_id), FOREIGN KEY(registered_by,firm_id) REFERENCES users(id,firm_id));
CREATE INDEX fee_installments_agreement ON fee_installments(firm_id,fee_agreement_id);
CREATE INDEX fee_receipts_agreement ON fee_receipts(firm_id,fee_agreement_id);

-- Mismo endurecimiento que 002_supabase_hardening.sql: ningún rol de navegador recibe privilegios SQL.
DO $$
DECLARE relation_name text;
BEGIN
 FOREACH relation_name IN ARRAY ARRAY['fee_agreements','fee_installments','fee_receipts']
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
