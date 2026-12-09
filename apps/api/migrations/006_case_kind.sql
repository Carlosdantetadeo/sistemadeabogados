-- R15 Casos personales y empresariales (en la interfaz «Caso»; en datos sigue siendo projects).
-- Cada caso es personal o empresarial; el empresarial exige la empresa del cliente. La materia pasa de data a columna.
ALTER TABLE projects ADD COLUMN kind text NOT NULL DEFAULT 'personal' CHECK(kind IN ('personal','business'));
ALTER TABLE projects ADD COLUMN company_name text;
ALTER TABLE projects ADD COLUMN matter text;
UPDATE projects SET matter=NULLIF(btrim(data->>'matter'),'') WHERE matter IS NULL AND data ? 'matter';
ALTER TABLE projects ADD CONSTRAINT projects_company_by_kind CHECK((kind='business' AND company_name IS NOT NULL AND btrim(company_name)<>'') OR (kind='personal' AND company_name IS NULL));
CREATE INDEX projects_kind ON projects(firm_id,kind);

-- R23 Cuota «hito procesal»: un honorario por hito pactado, distinto del bono de éxito (no exige segunda aprobación).
ALTER TABLE fee_installments DROP CONSTRAINT IF EXISTS fee_installments_kind_check;
ALTER TABLE fee_installments ADD CONSTRAINT fee_installments_kind_check CHECK(kind IN ('anticipo','cuota','hito','bono_exito','otro'));
