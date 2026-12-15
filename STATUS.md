# Estado de construcción

## Base disponible

- Word unificado aprobado y Markdown sincronizados mediante `tools/sync_spec.py`.
- Contrato OpenAPI v2 de diseño con esquemas de solicitud/respuesta por dominio y proyección separada de portal.
- Mockup HTML/CSS/JavaScript con datos ficticios, cinco perfiles, proyectos y expedientes paginados y simulación de recorridos.
- Backend inicial NestJS/TypeScript/PostgreSQL en [apps/api](apps/api/README.md), con migraciones y configuración de Vercel.
- Aplicación web real en [apps/web](apps/web/README.md) (React/TypeScript/Vite), etapa 1 del 2026-12-09: acceso con Supabase Auth + MFA, Clientes, Casos y Expedientes con equipo, permisos y traspaso, sin datos de demostración. Prueba de punta a punta `tools/check_web.py` contra la API real sobre PGlite. Etapa 2a (2026-12-09): Agenda, Casillas electrónicas y, en el expediente, Actuaciones, Tareas, Plazos (notificaciones), Audiencias e Historial. Etapa 2b: documentos con revisión básica en la API (Supabase Storage). Etapa 3: Finanzas → Resumen y Cobranza, y pestaña «Honorarios y gastos» del expediente. Pendiente 4: administración y portal del cliente.
- Estudio LeixDei dado de alta en Supabase el 2026-12-09 (superadministrador, gerente y abogado) con sus cuentas de Supabase Auth.
- Adaptadores de Supabase Auth y Storage; sesiones propias, comprobación MFA y migración de bloqueo a roles públicos de Supabase.
- Proyecto Supabase vinculado: `dpdtgpruudcqhebzcypq`. Migraciones `001`–`003` aplicadas el 2026-11-02: 46 tablas de negocio y una tabla técnica de migraciones, todas con RLS y sin privilegios para `anon`/`authenticated`. Checksums y trigger de auditoría comprobados nuevamente en modo de solo lectura el 2026-11-03.
- Configuración local en `apps/api/.env`, excluida de Git: conexiones PostgreSQL verificadas con TLS y certificado raíz de Supabase, URL y clave pública de Auth y secretos para trabajador y cola. `DATABASE_URL` utiliza Transaction pooler; `DIRECT_DATABASE_URL` utiliza Session pooler porque el endpoint directo no resuelve desde el equipo. Siguen pendientes los demás proveedores.
- Servidor MCP `supabase` añadido a Codex y autenticado mediante OAuth el 2026-11-03, restringido al proyecto vinculado y en modo de solo lectura. No proporciona a la API sus credenciales de ejecución.
- Pruebas HTTP y PostgreSQL embebido, además de comprobaciones documentales y del mockup. No equivalen a aceptación de producción.
- Verificación del backend el 2026-11-03: TypeScript y compilación correctos; las 14 pruebas automatizadas pasaron. Las pruebas usan servicios simulados y PostgreSQL embebido, sin acreditar todavía la conexión de ejecución a Supabase.

## Cambios aprobados posteriores al Word unificado

- **2026-12-09 · Equipo simple para estudios pequeños (R03, R15, R16, R17).** Aprobado por el usuario. Prevalece sobre el Word y sus exportaciones (`spec.md`, `acceptance.md`) hasta que el Word se actualice:
  - Socio responsable del caso opcional: por defecto quien lo crea. Puede ser abogado, gerente o superadministrador.
  - Abogado líder del caso y responsable legal del expediente: abogado, gerente o superadministrador.
  - El abogado líder opera todos los expedientes de su caso sin concesiones individuales (lectura, edición, actuaciones, tareas, etc.), sin economía, gestión de accesos ni borrado de documentos. Al cambiar el líder, el anterior pierde ese acceso.
  - Expediente: solo el responsable es obligatorio. Seguimiento y suplente son opcionales (migración `007_simple_team.sql`) y, si se indican, distintos. Igual en transferencias e importación.
- **2026-12-09 · Estado del caso sin fricción (R02, R15).** Aprobado por el usuario: el motivo al cambiar estado o editar un caso es opcional; la revisión de conflictos solo exige confirmar la revisión, y el detalle es obligatorio solo si hubo coincidencia resuelta. Activación también desde la lista de casos.
- **2026-12-09 · Plazos y casillas para estudios pequeños (R18, R19).** Aprobado por el usuario: soporte documental, suplente y verificación por un segundo profesional son opcionales. Un plazo registrado por quien ejerce queda vigente salvo que pida verificación; uno registrado por asistente queda por verificar (verifica otra persona que ejerza, gerencia incluida). Casillas: suplente y supervisor opcionales (migración `008_simple_deadlines.sql`). Presentado exige solo la fecha.
- **2026-12-09 · Finanzas sin permisos por proyecto (R07, R23).** Aprobado por el usuario: gerencia y superadmin ven y manejan la economía de todo su estudio sin permiso económico por proyecto ni por expediente; abogados y asistentes no ven importes salvo acceso económico explícito al proyecto. Cualquier persona del equipo con permiso de actuación registra gastos; lo registrado por gerencia queda aprobado y lo demás lo aprueba gerencia (persona distinta). El bono de éxito queda pactado al registrarlo; su aprobación adicional es opcional. Recibos y abonos solo se corrigen por reversión.
- **2026-12-09 · Portal del cliente por vínculo con el cliente (R09, R10, R16).** Aprobado por el usuario. Una cuenta cliente vinculada a un cliente (`client_memberships`) ve los expedientes no borrador de los casos no borrador de ese cliente sin concesión por expediente; solo lee lo que el estudio le publica (actuaciones y versiones revisadas de documentos operativos) y no puede escribir. Retirar el vínculo o la publicación corta el acceso. Las cuentas se crean con un enlace de un solo uso de Supabase Auth (`generate_link`), que el estudio entrega a mano; el enlace no se guarda.

## Publicación y comprobación remota · 2026-11-04

- Prototipo publicado en [sistemadeabogados.vercel.app](https://sistemadeabogados.vercel.app), proyecto Vercel `sistemadeabogados`, equipo `manuelamericangym-2674`. Sus pantallas siguen usando datos ficticios en memoria. Las rutas `/api`, `/auth` y `/healthz` llegan a la API mediante reescrituras bajo el mismo origen; esto no convierte las pantallas simuladas en un frontend funcional.
- API publicada en [sistemadeabogados-api.vercel.app](https://sistemadeabogados-api.vercel.app), despliegue `dpl_CJtcptYeeY4LPVWxMhjqnQfBGda4`. Se verificaron por HTTPS, tanto en su dominio como a través del sitio: salud HTTP 200, acceso sin sesión y con sesión inválida HTTP 401, consulta de sesiones contra Supabase, CORS, encabezados de Helmet y `Cache-Control: no-store`. El ajuste de entrada de NestJS pasó compilación local/remota y la prueba HTTP central de sesiones, CSRF y permisos.
- Comprobación del sitio publicado aprobada: HTML y seis recursos con HTTP 200; archivos `.env`, `.env.local`, metadatos de Vercel y documentos internos con HTTP 404. Las pruebas existentes del mockup pasaron contra la URL remota en Edge: cinco perfiles, navegación a 360/768/1440, publicaciones, economía y transferencias, sin errores JavaScript. Esto solo verifica el prototipo.
- Revisión remota de Supabase del 2026-11-03: estado `ACTIVE_HEALTHY`, 47 tablas con RLS, cero privilegios de navegador, migraciones `001`–`003` y trigger de auditoría correctos. No había estudios, usuarios internos, usuarios de Auth, factores MFA verificados ni buckets. El 2026-11-04 se verificaron de nuevo los checksums y la conexión PostgreSQL; el estudio sigue sin inicializarse y falta el bootstrap.
- Auth tiene correo y TOTP habilitados, firma ES256 y clave pública disponible. Su URL sigue en `http://localhost:3000`, no tiene redirecciones autorizadas ni SMTP propio; no hay login real en el prototipo publicado. La clave pública se incorporó al `.env` local de la API sin exponer secretos.
- Vercel no pudo conectar el repositorio porque falta la conexión de inicio de sesión con GitHub en esa cuenta. La publicación mediante CLI sí se completó; los despliegues automáticos desde Git siguen pendientes.

Para repetir la publicación del prototipo: `vercel deploy --prod --yes --cwd mockup --scope manuelamericangym-2674`. Para la API, ejecutar desde la raíz `vercel deploy --prod --yes --scope manuelamericangym-2674`. Cada proyecto tiene una lista permitida de archivos que excluye credenciales y configuración local. Los proyectos se despliegan por separado.

Configuración de la API: proyecto Vercel `sistemadeabogados-api` vinculado a la raíz del repositorio, con directorio de aplicación `apps/api`, NestJS y Node 22. La inspección de despliegue reconoce 26 archivos y excluye `.env`, herramientas y credenciales. Las variables de producción están configuradas y la conexión de ejecución a Supabase está comprobada. No se configuró Preview contra la base de producción.

El `.env` de la raíz se ordenó con nombres de variable para las cuatro claves aportadas y las conexiones PostgreSQL posteriores. La contraseña de las cadenas se corrigió retirando los corchetes del ejemplo después de verificar la autenticación. Las conexiones y el certificado público también están en `apps/api/.env`, con validación TLS activada; no se incluyeron secretos en los archivos de despliegue ni en Git.

## Implementación y configuración pendiente

Los módulos siguientes ya tienen código de servidor, pero las tareas T01–T28 no se declaran completadas sin ejecutar sus escenarios en el entorno configurado. La estructura PostgreSQL está aplicada, la API está desplegada y su conexión de ejecución fue comprobada. Falta completar el bootstrap, Auth/MFA, Storage, proveedores y el frontend funcional.

| Área | Backend disponible | Lo que falta para operar |
|---|---|---|
| Identidad y cuentas | OIDC/Supabase JWT verificados, MFA, sesiones, CSRF, invitación, suspensión y revocación; acceso excepcional de soporte con dos custodios, motivo, expediente, acciones y caducidad de hasta 24 horas (migración `005`, aplicada en Supabase) | Configurar y ensayar Supabase Auth/correo, recuperación y secretos reales |
| Clientes, proyectos y expedientes | En la interfaz el proyecto se llama «Caso»: Cliente → Caso → Expediente. Tipo de caso personal/empresarial con empresa obligatoria si es empresarial, materia y filtro por tipo (migración `006`). Migraciones 001–006 aplicadas en Supabase (004–006 el 2026-12-09). En el sitio, «Casos» tiene el modo «Estudio (datos reales)»: inicio de sesión con Supabase Auth + MFA TOTP, lista, ficha con expedientes, nuevo caso (con cliente nuevo), edición de tipo/materia y activación tras revisión de conflictos contra la API; el resto del sitio sigue en demostración; conexión verificada y API de creación/consulta, revisión de conflictos, filtros y paginación | Alta inicial del estudio (`supabase/alta_estudio_supabase.sql` o `npm run db:bootstrap`), cuentas en Supabase Auth y validar volumen/concurrencia nativos |
| Equipo y permisos | Política en servidor, concesiones, periodos, revocación y transferencia auditada | Ensayar todos los reemplazos/delegaciones/cobertura con equipo y cuentas reales de prueba |
| Actuaciones y documentos | Revisiones, cargas PUT privadas, análisis en cola, incorporación, versiones, publicación y baja lógica | Crear bucket privado y configurar procesador real de malware/contenido activo/preview; probar con muestras autorizadas |
| OCR de documentos | Cola, adaptador HTTP de motor, texto por página, revisión separada y permisos | Resolver D09 y conectar/evaluar un motor real; no hay escáner ni cálculo jurídico automático |
| Plazos y casillas | Propuesta, verificación por otra persona, presentación, casillas y calendario de avisos | Aprobar calendario, configurar scheduler/trabajador y SMTP; ensayar fallos y escalamiento |
| Economía | Honorarios por caso con cuota «hito procesal» (migración `006`); decimales exactos, aprobación independiente, reservas, facturación externa, abonos/reversiones e idempotencia | Validar D05 y concurrencia multiinstancia contra PostgreSQL real |
| Portal y reportes | Proyección reducida, audiencia, descargas autenticadas por rangos, reportes CSV/PDF con caducidad | Conectar el frontend y verificar todas las revocaciones y exportaciones en despliegue |
| Importación | CSV/XLSX, mapa, validación por grupos, fuentes y borradores sin accesos automáticos | Ensayar datos autorizados, reversión operativa y volumen; completar soporte/revisión de plazos antes de activarlos |
| Ficha judicial (CEJ) | «Importar desde CEJ» en el resumen del expediente judicial: el abogado consulta la CEJ (resuelve su verificación), copia el reporte y lo pega; un único lector determinista (`apps/api/src/judicial-parser.ts`, sin IA ni consultas al PJ) da las mismas casillas para texto pegado y OCR revisado: número PJ normalizado, fechas ISO, mayúsculas sin tildes, partes y seguimiento. Revisión previa; el servidor renormaliza, rechaza otro número de expediente, crea actuaciones sin duplicar y audita | Ensayar con reportes reales del CEJ de LeixDei y ajustar etiquetas si cambian; botón de OCR en Documentos cuando haya motor (D09). Sin scraping automático: la CEJ está protegida (Radware y captcha) |
| PWA y operación | Layout responsivo y aviso de desconexión | Manifiesto, instalación, caché pública, monitoreo, respaldos y restauración probada |
| IA y conectores | Desactivados | Solo implementar tras decisiones y aceptación habilitantes |

## Próximo orden de construcción

1. ~~Bootstrap del estudio~~ hecho el 2026-12-09. Antes: definir correo/nombre del administrador para el bootstrap inicial del estudio **LeixDei**, nombre indicado por el usuario y aplicado a la interfaz publicada. Las conexiones PostgreSQL están configuradas y la estructura ya está aplicada; no se ha ejecutado el bootstrap. Separar Preview y producción.
2. Configurar Auth/MFA, bucket privado, procesadores de documentos/OCR, SMTP y trabajador/scheduler. Resolver D01–D06, D08 y D09 según la operación.
3. Frontend React/TypeScript en `apps/web`: etapa 1 lista; seguir con las etapas 2–4 y reemplazar el sitio del prototipo tras la revisión del usuario.
4. Ejecutar A01–A38 contra el entorno real de prueba, completar los comportamientos/limitaciones que revele el ensayo y medir p95, respaldos y restauración. Implementar PWA y operación pendiente.
5. Revisar y aprobar el despliegue de producción con evidencia. IA mantiene D07 y A39–A40 antes de activación.

No se fijan porcentajes de avance ni se presenta el backend como producción certificada por pasar pruebas locales. Ver [instrucciones y limitaciones](apps/api/README.md).
