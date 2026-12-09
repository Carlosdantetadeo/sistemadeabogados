# Aplicación web del estudio (apps/web)

Interfaz real de LeixDei sobre la API (`apps/api`). Reemplaza al prototipo de `mockup/`, que queda como referencia visual.
React 19 + TypeScript + Vite, sin datos de demostración: todo lo que muestra viene de la API y depende del perfil y los accesos de la cuenta.

## Etapa 1 (esta versión)

- Acceso con Supabase Auth (correo y contraseña) y MFA TOTP obligatorio para el personal; intercambio por la sesión propia de la API (cookies HttpOnly + CSRF). Los tokens de Supabase no se guardan.
- Cartera: Clientes (lista con casos y expedientes, ficha, alta y edición), Casos (filtros en la URL, ficha, alta con cliente nuevo, edición de tipo/empresa/materia, revisión de conflictos y activación, cambio de estado) y Expedientes (filtros, ficha, alta con equipo inicial, edición, cambios de estado, equipo vigente, permisos individuales, retiro de acceso y transferencia de responsable con reasignación de pendientes).
- Perfil cliente: portal en preparación (etapa 4). Las secciones de etapas posteriores no aparecen en el menú.

## Desarrollo

```sh
npm install
npm run dev          # http://localhost:5173, /api y /auth → VITE_API_PROXY (por defecto http://localhost:3000)
npm run typecheck
npm run build        # dist/
```

Prueba de punta a punta contra la API real sobre PGlite (sin servicios externos):

```sh
npm run build && python ../../tools/check_web.py
```

Levanta `apps/api/test/e2e-server.ts` y `vite preview`, y recorre acceso con MFA (Supabase simulado), alta de cliente, caso, conflictos, expediente, equipo y permisos, traspaso, estados, conflicto de versión, filtros, perfiles gerente/abogado/cliente, sesión vencida y anchos de 360/768/1440 px. Las capturas quedan en `screenshots/`.

## Despliegue

`vercel.json` reescribe `/api`, `/auth` y `/healthz` a la API, sirve la SPA y fija cabeceras de seguridad (CSP sin orígenes externos salvo Supabase Auth, sin marcos, HSTS). El origen donde se publique debe figurar en `APP_ORIGIN` de la API (admite varios separados por comas).
