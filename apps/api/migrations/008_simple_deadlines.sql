-- R18 R19 Plazos y casillas para estudios pequeños: el suplente del plazo y el suplente/supervisor de la casilla son opcionales.
-- Si se indican, siguen siendo personas distintas del responsable (CHECK existentes).
ALTER TABLE deadlines ALTER COLUMN backup_id DROP NOT NULL;
ALTER TABLE mailboxes ALTER COLUMN backup_id DROP NOT NULL;
ALTER TABLE mailboxes ALTER COLUMN supervisor_id DROP NOT NULL;
