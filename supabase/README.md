# Configuración de Supabase

Proyecto indicado: `dpdtgpruudcqhebzcypq`.
URL pública: `https://dpdtgpruudcqhebzcypq.supabase.co`.

Verificado nuevamente en modo de solo lectura el 2026-11-03: acceso de la CLI
y vínculo local completados; migraciones `001`–`003` aplicadas el 2026-11-02.
Las 47 tablas de `public` tienen RLS y no
conceden privilegios a `anon` ni `authenticated`. El trigger de auditoría está
activo y los checksums coinciden con el código local. La API fue publicada y
su conexión de ejecución verificada el 2026-11-04; ver [estado y pendientes](../STATUS.md).

El 2026-11-03 se añadió el servidor MCP `supabase` a la configuración global
de Codex y se completó la autenticación OAuth. Está habilitado para este
proyecto con `read_only=true`; `codex mcp list` confirmó `enabled` y `OAuth`.
Tras recargar el cliente, `/mcp` permite revisar los servidores activos.
Este acceso de consulta no sustituye las credenciales PostgreSQL ni Auth/Storage
que la API necesita para ejecutarse.

La revisión previa al despliegue del 2026-11-03 confirmó que el proyecto está
activo y las migraciones están aplicadas, pero todavía no tiene estudios,
usuarios, factores MFA verificados ni buckets. Auth ofrece firma ES256 y TOTP,
pero conserva `http://localhost:3000` como URL y no tiene SMTP propio.
La clave pública de Auth, las conexiones PostgreSQL y el certificado raíz
están en `apps/api/.env`; falta completar bootstrap, Auth de cuentas reales,
Storage y los proveedores restantes. El 2026-11-04 se comprobó la consulta de
sesiones desde la [API en Vercel](https://sistemadeabogados-api.vercel.app/healthz).
El [prototipo publicado](https://sistemadeabogados.vercel.app) reenvía las rutas
de API y autenticación al backend, pero sus pantallas siguen usando datos ficticios.

Desde la raíz del repositorio:

```sh
supabase login
supabase link --project-ref dpdtgpruudcqhebzcypq
```

La cuenta autenticada debe tener acceso a ese proyecto. `supabase init` crea
la configuración local; `supabase link` no crea las tablas de la aplicación.
La configuración de `config.toml` corresponde al entorno local y no acredita
que Auth, Storage o la base remota estén configurados.

Las migraciones de esta aplicación siguen en `apps/api/migrations` y se aplican
con `npm run db:migrate`, usando `DIRECT_DATABASE_URL` y las instrucciones de
[configuración del backend](../apps/api/README.md). El ejecutor conserva sus
checksums en `schema_migrations`. `supabase db push` no aplica esas migraciones;
no mantener una segunda copia de ellas dentro de esta carpeta.

Las credenciales pertenecen a `apps/api/.env` o al gestor de secretos del
hosting. `.temp` y `.branches` son archivos locales ignorados por Git.
El token personal de administración se guarda en el `.env` de la raíz,
ignorado por Git; no es una variable del frontend ni una credencial de ejecución
del backend. El acceso se completó con Supabase CLI 3.0.0.
