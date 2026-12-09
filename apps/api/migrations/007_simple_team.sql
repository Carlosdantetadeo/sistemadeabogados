-- R03 R17 Equipo simple para estudios pequeños: el expediente exige solo responsable legal.
-- Seguimiento y suplente pasan a ser opcionales; si se indican, siguen siendo personas distintas (CHECK existente).
ALTER TABLE cases ALTER COLUMN followup_id DROP NOT NULL;
ALTER TABLE cases ALTER COLUMN backup_id DROP NOT NULL;
