"""Prueba de punta a punta de apps/web (etapa 1) contra la API real sobre PGlite.

Levanta apps/api/test/e2e-server.ts y `vite preview` (requiere `npm run build` en apps/web) y recorre:
acceso con MFA (Supabase simulado), clientes, casos, expedientes, equipo y permisos, traspaso, estados,
filtros, perfiles (gerente, abogado, cliente), sesión vencida y anchos de 360/768/1440 px.
"""
import json, os, re, subprocess, sys, time, urllib.request
from pathlib import Path
from playwright.sync_api import sync_playwright, expect

ROOT = Path(__file__).resolve().parents[1]
API_PORT, WEB_PORT = 3100, 4173
WEB = f'http://127.0.0.1:{WEB_PORT}'
from datetime import datetime, timedelta, timezone as _tz
TODAY_PLUS_5 = (datetime.now(_tz(timedelta(hours=-5))) + timedelta(days=5)).strftime('%Y-%m-%d')
TODAY_MINUS_3 = (datetime.now(_tz(timedelta(hours=-5))) - timedelta(days=3)).strftime('%Y-%m-%d')
NPX = 'npx.cmd' if os.name == 'nt' else 'npx'


def assert_aligned(dlg, name):
    """Los controles de una misma fila de .form-grid empiezan a la misma altura y tienen el mismo alto."""
    rows = dlg.evaluate("""d => [...d.querySelectorAll('.form-grid')].map(g => [...g.children].map(f => { const c = f.querySelector('input,select,textarea'); if (!c) return null; const r = c.getBoundingClientRect(), l = f.querySelector('label').getBoundingClientRect(); return [Math.round(f.getBoundingClientRect().top), Math.round(r.top), Math.round(r.height), Math.round(l.top)]; }).filter(Boolean))""")
    for grid in rows:
        byrow = {}
        for top, ctop, h, ltop in grid: byrow.setdefault(top, []).append((ctop, h, ltop))
        for items in byrow.values():
            assert len({c for c, _, _ in items}) == 1 and len({h for _, h, _ in items}) == 1 and len({l for _, _, l in items}) == 1, f'{name}: campos desalineados {items}'

def start(cmd, cwd, env=None):
    return subprocess.Popen(cmd, cwd=cwd, env={**os.environ, **(env or {})}, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, encoding='utf-8')

api = start([NPX, 'tsx', 'test/e2e-server.ts', str(API_PORT), WEB], ROOT / 'apps/api')
info = None
for line in api.stdout:
    if line.startswith('{"ready"'):
        info = json.loads(line); break
assert info, 'La API de prueba no arrancó'
web = start([NPX, 'vite', 'preview', '--port', str(WEB_PORT), '--strictPort', '--host', '127.0.0.1'], ROOT / 'apps/web', {'VITE_API_PROXY': f'http://127.0.0.1:{API_PORT}'})
for _ in range(60):
    try: urllib.request.urlopen(WEB + '/', timeout=1); break
    except Exception: time.sleep(0.5)

def cookies(who):
    return [{'name': k, 'value': v, 'url': WEB} for k, v in (p.split('=', 1) for p in info['sessions'][who]['cookie'].split('; '))]

errors = []
def watch(page):
    page.on('pageerror', lambda e: errors.append('pageerror: ' + str(e)))
    page.on('response', lambda r: r.status == 400 and r.url.startswith(WEB) and errors.append(f'400: {r.request.method} {r.url} {r.request.post_data or ""} -> {r.text()[:200]}'))
    page.on('console', lambda m: m.type == 'error' and not re.search(r'status of (400|401|403|404|409|422)', m.text) and errors.append('console: ' + m.text))

def no_overflow(page, label):
    for w in (360, 768, 1440):
        page.set_viewport_size({'width': w, 'height': 900}); page.wait_for_timeout(100)
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth'), (label, w)
    page.set_viewport_size({'width': 1440, 'height': 900})

try:
    with sync_playwright() as p:
        browser = p.chromium.launch(channel='msedge', headless=True)

        # ---------- Acceso: contraseña, alta de MFA y entrada (Supabase simulado; la sesión la da la API real) ----------
        ctx = browser.new_context(viewport={'width': 1440, 'height': 900}); page = ctx.new_page(); watch(page)
        SUPA = 'https://fake.supabase.test'
        page.route(WEB + '/auth/supabase/config', lambda r: r.fulfill(json={'url': SUPA, 'publishableKey': 'pk_test'}))
        def exchange(route):
            token = json.loads(route.request.post_data)['accessToken']
            if token != 'aal2':
                return route.fulfill(status=403, json={'code': 'MFA_REQUIRED', 'message': 'Completa MFA'})
            ctx.add_cookies(cookies('manager')); route.fulfill(json={'ok': True})
        page.route(WEB + '/auth/supabase/exchange', exchange)
        def supa(route):
            r = route.request; path = r.url.split(SUPA, 1)[1].split('?')[0]; body = json.loads(r.post_data) if r.post_data else {}
            cors = {'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': '*'}
            if r.method == 'OPTIONS': return route.fulfill(status=204, headers=cors)
            def ok(d, s=200): route.fulfill(status=s, json=d, headers=cors)
            if path == '/auth/v1/token': return ok({'access_token': 'aal1', 'user': {'factors': []}}) if body.get('password') == 'clave-correcta' else ok({'msg': 'Invalid login credentials'}, 400)
            if path == '/auth/v1/user': return ok({'factors': []})
            if path == '/auth/v1/factors': return ok({'id': 'f1', 'totp': {'qr_code': 'data:image/svg+xml;utf-8,<svg roto', 'secret': 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP', 'uri': 'otpauth://totp/LeixDei:maria@estudio.pe?secret=JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP&issuer=LeixDei'}})
            if path.endswith('/challenge'): return ok({'id': 'c1'})
            if path.endswith('/verify'): return ok({'access_token': 'aal2'}) if body.get('code') == '123456' else ok({'msg': 'Invalid TOTP code entered'}, 422)
            ok({}, 404)
        page.route(SUPA + '/**', supa)
        page.goto(WEB + '/')
        expect(page.get_by_role('heading', name='Entrar al estudio')).to_be_visible()
        assert 'PROTOTIPO' not in page.content() and 'Simular perfil' not in page.content()
        page.get_by_label('Correo', exact=True).fill('maria@estudio.pe'); page.get_by_label('Contraseña', exact=True).fill('mala')
        page.get_by_role('button', name='Entrar').click()
        expect(page.get_by_role('alert')).to_have_text('Correo o contraseña incorrectos.')
        page.get_by_label('Contraseña', exact=True).fill('clave-correcta'); page.get_by_role('button', name='Entrar').click()
        expect(page.get_by_role('heading', name='Activa la verificación en dos pasos')).to_be_visible()
        page.get_by_text('¿No puedes escanear? Escribe la clave a mano').click()
        expect(page.get_by_text('JBSW Y3DP EHPK 3PXP JBSW Y3DP EHPK 3PXP')).to_be_visible()
        expect(page.get_by_role('button', name='Copiar clave')).to_be_visible()
        page.wait_for_timeout(300)
        assert page.locator('.live-qr img').evaluate('i => i.complete && i.naturalWidth >= 200 && i.src.startsWith("data:image/png")'), 'El código QR no se dibuja'  # se genera en la app desde otpauth://, sin depender de la imagen de Supabase
        page.get_by_label('Código de 6 dígitos', exact=True).fill('000000'); page.get_by_role('button', name='Activar y entrar').click()
        expect(page.get_by_role('alert')).to_contain_text('Código incorrecto')
        page.get_by_label('Código de 6 dígitos', exact=True).fill('123456'); page.get_by_role('button', name='Activar y entrar').click()
        expect(page.get_by_role('heading', name='Agenda', exact=True)).to_be_visible()
        expect(page.get_by_text('Nada pendiente en este periodo')).to_be_visible()
        expect(page.locator('.sidebar')).to_contain_text('María Cárdenas')
        expect(page.locator('.sidebar')).to_contain_text('Gerente')
        nav = [x.strip().lower() for x in page.locator('nav[aria-label="Navegación principal"]').inner_text().split('\n') if x.strip()]
        assert nav == ['trabajo diario', 'agenda', 'casillas electrónicas', 'cartera', 'clientes', 'casos', 'expedientes', 'finanzas', 'resumen', 'cobranza'], nav
        page.get_by_role('link', name='Casos').click(); expect(page.get_by_text('Aún no hay casos')).to_be_visible()
        page.screenshot(path=str(ROOT / 'apps/web/screenshots/casos-vacio.png'))

        # ---------- Cliente → caso empresarial → conflictos → expediente ----------
        page.get_by_role('link', name='Clientes').click()
        page.get_by_role('button', name='Nuevo cliente').click()
        dlg = page.locator('dialog[open]')
        dlg.get_by_label('Tipo', exact=True).select_option('company'); dlg.get_by_label('Nombre o razón social', exact=True).fill('Comercial Andina SAC')
        dlg.get_by_label('Tipo de documento', exact=True).select_option('RUC'); dlg.get_by_label('Número de documento', exact=True).fill('20123456789')
        dlg.get_by_role('button', name='Registrar').click()
        expect(page.get_by_role('heading', name='Comercial Andina SAC')).to_be_visible()
        page.get_by_role('button', name='Nuevo caso empresarial').click()
        dlg = page.locator('dialog[open]')
        expect(dlg.get_by_label('Tipo de caso', exact=True)).to_have_value('business')
        dlg.get_by_label('Nombre del caso', exact=True).fill('Contrato de distribución'); dlg.get_by_label('Empresa', exact=True).fill('')
        dlg.get_by_label('Materia', exact=True).select_option('Comercial'); dlg.get_by_label('Abogado líder (lleva el caso)', exact=True).select_option(label='Lucía Torres · Abogado')
        assert_aligned(dlg, 'Nuevo caso'); dlg.screenshot(path=str(ROOT / 'apps/web/screenshots/form-caso.png'))
        dlg.get_by_role('button', name='Crear caso').click()
        assert dlg.get_by_label('Empresa', exact=True).evaluate('e => !e.validity.valid')  # el navegador exige la empresa
        dlg.get_by_label('Empresa', exact=True).fill('Comercial Andina SAC'); dlg.get_by_role('button', name='Crear caso').click()
        expect(page.get_by_role('heading', name='Contrato de distribución')).to_be_visible()
        expect(page.locator('.meta-grid')).to_contain_text('Borrador')
        expect(page.locator('.meta-grid')).to_contain_text('María Cárdenas')  # socio desde el directorio
        expect(page.get_by_role('button', name='Nuevo expediente')).to_have_count(0)
        page.get_by_role('button', name='Revisar conflictos y activar').click()
        dlg = page.locator('dialog[open]')
        dlg.get_by_label('Resultado de la revisión de conflictos', exact=True).select_option('resolved'); dlg.get_by_role('checkbox').check()
        dlg.get_by_role('button', name='Activar caso').click(); expect(dlg.locator('#form-error')).to_contain_text('Explica cómo se resolvió')
        dlg.get_by_label('Resultado de la revisión de conflictos', exact=True).select_option('clear'); dlg.get_by_role('button', name='Activar caso').click()
        expect(page.locator('.meta-grid')).to_contain_text('Activo')
        page.get_by_role('button', name='Nuevo expediente').click()
        dlg = page.locator('dialog[open]')
        dlg.get_by_label('Título del expediente', exact=True).fill('Cobro de facturas impagas')
        dlg.get_by_label('Etapa', exact=True).fill('Postulatoria'); dlg.get_by_label('Próxima acción', exact=True).fill('Presentar demanda')
        dlg.get_by_label('Responsable legal', exact=True).select_option(label='Lucía Torres · Abogado')
        dlg.get_by_label('Seguimiento (opcional)', exact=True).select_option(label='Paola Díaz · Asistente'); dlg.get_by_label('Suplente (opcional)', exact=True).select_option(label='Paola Díaz · Asistente')
        assert_aligned(dlg, 'Nuevo expediente'); dlg.screenshot(path=str(ROOT / 'apps/web/screenshots/form-expediente.png'))
        dlg.get_by_role('button', name='Crear expediente').click()
        expect(dlg.get_by_role('alert')).to_have_text('Seguimiento y suplente deben ser personas distintas.')
        dlg.get_by_label('Suplente (opcional)', exact=True).select_option(label='Diego Paredes · Abogado'); dlg.get_by_role('button', name='Crear expediente').click()
        expect(page.get_by_role('heading', name='Cobro de facturas impagas')).to_be_visible()
        meta = page.locator('.meta-grid')
        for t in ('Lucía Torres', 'Paola Díaz', 'Diego Paredes', 'Postulatoria', 'Presentar demanda', 'Comercial Andina SAC', 'Empresarial'): expect(meta).to_contain_text(t)
        case_url = page.url
        page.screenshot(path=str(ROOT / 'apps/web/screenshots/expediente.png'))

        # ---------- Equipo y permisos ----------
        page.get_by_role('tab', name='Equipo y permisos').click()
        team = page.locator('.card').filter(has_text='Equipo vigente')
        for t in ('Lucía Torres', 'Responsable', 'Paola Díaz', 'Seguimiento', 'Diego Paredes', 'Suplente', 'María Cárdenas', 'Creador'): expect(team).to_contain_text(t)
        expect(team.locator('.lead-item')).to_contain_text('Abogado líder del caso')
        grants = page.locator('.card').filter(has_text='Permisos individuales')
        expect(grants).to_contain_text('Gestionar accesos')
        page.get_by_role('button', name='Dar acceso').click()
        dlg = page.locator('dialog[open]')
        dlg.get_by_label('Persona', exact=True).select_option(label='Ana Dueña · Superadministrador')
        expect(dlg.get_by_label('Dar de baja documentos', exact=True)).to_be_visible()
        expect(dlg.get_by_label('Verificar plazos', exact=True)).to_have_count(0)
        dlg.get_by_label('Descargar', exact=True).uncheck(); dlg.get_by_label('Motivo', exact=True).fill('Revisión de la cuenta por dirección')
        dlg.get_by_role('button', name='Dar acceso').click()
        row = grants.locator('.list-item').filter(has_text='Ana Dueña')
        expect(row).to_contain_text('Consultar'); expect(row).not_to_contain_text('Descargar')
        row.get_by_role('button', name='Retirar acceso').click()
        dlg = page.locator('dialog[open]'); dlg.get_by_label('Motivo', exact=True).fill('Ya no es necesario'); dlg.get_by_role('button', name='Retirar acceso').click()
        expect(grants.locator('.list-item').filter(has_text='Ana Dueña')).to_have_count(0)
        page.get_by_role('button', name='Transferir responsable').click()
        dlg = page.locator('dialog[open]')
        expect(dlg.get_by_text('No hay tareas ni plazos pendientes que reasignar.')).to_be_visible()
        dlg.get_by_label('Nuevo responsable', exact=True).select_option(label='Diego Paredes'); dlg.get_by_label('Suplente (opcional)', exact=True).select_option(label='Lucía Torres')
        dlg.get_by_label('El responsable anterior sigue como colaborador (sin publicar).', exact=True).check()
        dlg.get_by_label('Motivo', exact=True).fill('Reparto de carga del área comercial'); dlg.get_by_role('button', name='Transferir').click()
        expect(team.locator('.list-item').filter(has_text='Responsable')).to_contain_text('Diego Paredes')
        expect(team.locator('.list-item').filter(has_text='Colaborador')).to_contain_text('Lucía Torres')
        page.get_by_role('tab', name='Resumen').click()
        expect(page.locator('.meta-grid')).to_contain_text('Diego Paredes')

        # ---------- Estado y edición del expediente ----------
        page.get_by_role('button', name='Cambiar estado').click()
        dlg = page.locator('dialog[open]'); dlg.get_by_label('Nuevo estado', exact=True).select_option(label='En trámite'); dlg.get_by_label('Motivo', exact=True).fill('Demanda presentada'); dlg.get_by_role('button', name='Guardar').click()
        expect(page.locator('.meta-grid')).to_contain_text('En trámite')
        page.get_by_role('button', name='Editar').click()
        dlg = page.locator('dialog[open]'); dlg.get_by_label('Etapa', exact=True).fill('Saneamiento'); dlg.get_by_label('Motivo', exact=True).fill('Avance procesal'); dlg.get_by_role('button', name='Guardar').click()
        expect(page.locator('.meta-grid')).to_contain_text('Saneamiento')
        # Conflicto de versión: otra pestaña cambió el expediente.
        page.get_by_role('button', name='Editar').click()
        other = ctx.new_page(); other.goto(case_url); other.get_by_role('button', name='Editar').click()
        d2 = other.locator('dialog[open]'); d2.get_by_label('Próxima acción', exact=True).fill('Contestar traslado'); d2.get_by_label('Motivo', exact=True).fill('Cambio en otra pestaña'); d2.get_by_role('button', name='Guardar').click()
        expect(other.locator('.meta-grid')).to_contain_text('Contestar traslado'); other.close()
        dlg = page.locator('dialog[open]'); dlg.get_by_label('Etapa', exact=True).fill('Probatoria'); dlg.get_by_label('Motivo', exact=True).fill('Intento con versión vieja'); dlg.get_by_role('button', name='Guardar').click()
        expect(dlg.get_by_role('alert')).to_contain_text('Otra persona cambió este registro')
        dlg.get_by_role('button', name='Cancelar').click()

        # ---------- Listas, filtros y caso personal ----------
        page.get_by_role('link', name='Expedientes').click()
        expect(page.locator('.project-table tbody tr')).to_have_count(1)
        expect(page.locator('.project-table')).to_contain_text('Contrato de distribución')
        page.get_by_label('Estado', exact=True).select_option(label='Cerrado'); expect(page.get_by_text('No hay expedientes que coincidan')).to_be_visible()
        page.get_by_role('button', name='Limpiar filtros (1)').click(); expect(page.locator('.project-table tbody tr')).to_have_count(1)
        page.get_by_role('link', name='Casos').click()
        page.get_by_label('Tipo', exact=True).select_option('personal'); expect(page.get_by_text('No hay casos que coincidan')).to_be_visible()
        page.get_by_label('Tipo', exact=True).select_option('business'); expect(page.locator('.project-table tbody tr')).to_have_count(1)
        page.get_by_label('Buscar', exact=True).fill('Andina'); page.get_by_label('Buscar', exact=True).press('Enter'); expect(page.locator('.project-table tbody tr')).to_have_count(1)
        assert 'kind=business' in page.url and 'q=Andina' in page.url
        page.reload(); expect(page.locator('.project-table tbody tr')).to_have_count(1)  # los filtros viven en la URL
        page.get_by_role('button', name='Limpiar filtros (2)').click()
        page.get_by_role('button', name='Nuevo caso').click()
        dlg = page.locator('dialog[open]')
        dlg.get_by_label('Nombre del caso', exact=True).fill('Divorcio de mutuo acuerdo'); dlg.get_by_role('button', name='+ Registrar un cliente nuevo').click()
        dlg.get_by_label('Nombre o razón social del cliente', exact=True).fill('Rosa Pérez'); dlg.get_by_label('Abogado líder (lleva el caso)', exact=True).select_option(label='Lucía Torres · Abogado')
        assert_aligned(dlg, 'Nuevo caso'); dlg.screenshot(path=str(ROOT / 'apps/web/screenshots/form-caso.png'))
        dlg.get_by_role('button', name='Crear caso').click()
        expect(page.get_by_role('heading', name='Divorcio de mutuo acuerdo')).to_be_visible()
        expect(page.locator('.meta-grid')).to_contain_text('Personal')
        expect(page.locator('.note').filter(has_text='Borrador:')).to_contain_text('Revisar conflictos y activar')
        # activar desde la lista, sin motivo
        page.goto(WEB + '/casos'); page.get_by_role('button', name='Activar caso Divorcio de mutuo acuerdo').click()
        dlg = page.locator('dialog[open]'); dlg.get_by_role('checkbox').check(); dlg.get_by_role('button', name='Activar caso').click()
        expect(page.locator('tr').filter(has_text='Divorcio de mutuo acuerdo')).to_contain_text('Activo')
        expect(page.get_by_role('button', name='Activar caso Divorcio de mutuo acuerdo')).to_have_count(0)
        # cambiar estado sin motivo
        page.get_by_role('button', name='Abrir caso Divorcio de mutuo acuerdo').click(); page.get_by_role('button', name='Cambiar estado').click()
        dlg = page.locator('dialog[open]'); dlg.get_by_label('Nuevo estado', exact=True).select_option('suspended'); dlg.get_by_role('button', name='Guardar').click()
        expect(page.locator('.meta-grid')).to_contain_text('Suspendido')
        page.get_by_role('link', name='Clientes').click()
        expect(page.locator('.client-item')).to_have_count(2)
        page.get_by_label('Buscar clientes', exact=True).fill('Cobro'); expect(page.locator('.client-item')).to_have_count(1)
        expect(page.locator('.client-item')).to_contain_text('Cobro de facturas impagas')
        page.screenshot(path=str(ROOT / 'apps/web/screenshots/clientes.png'))
        # ---------- Etapa 2: actuaciones, tareas, plazos, audiencias, historial, agenda y casillas ----------
        page.goto(case_url); page.get_by_role('tab', name='Actuaciones').click()
        page.get_by_role('button', name='Registrar actuación').click(); dlg = page.locator('dialog[open]')
        dlg.get_by_label('Título', exact=True).fill('Demanda presentada'); dlg.get_by_label('Descripción', exact=True).fill('Se presentó la demanda de obligación de dar suma de dinero.')
        dlg.get_by_label('Próximo paso (opcional)', exact=True).fill('Esperar admisión'); dlg.get_by_role('button', name='Registrar').click()
        expect(page.locator('.timeline')).to_contain_text('Demanda presentada'); expect(page.locator('.timeline')).to_contain_text('Próximo paso: Esperar admisión')
        page.get_by_role('tab', name='Tareas').click(); page.get_by_role('button', name='Nueva tarea').click(); dlg = page.locator('dialog[open]')
        dlg.get_by_label('Tarea', exact=True).fill('Preparar anexos'); dlg.get_by_label('Prioridad', exact=True).select_option('high'); dlg.get_by_role('button', name='Crear tarea').click()
        task = page.locator('.task-item').filter(has_text='Preparar anexos'); expect(task).to_contain_text('Prioridad alta'); expect(task).to_contain_text('Vence hoy')
        task.get_by_role('button', name='Empezar').click(); expect(task).to_contain_text('En curso')
        page.get_by_role('tab', name='Plazos').click(); page.get_by_role('button', name='Registrar notificación').click(); dlg = page.locator('dialog[open]')
        dlg.get_by_label('Qué se notificó', exact=True).fill('Resolución 2: admite la demanda')
        dlg.get_by_label('Qué hay que hacer', exact=True).fill('Absolver excepciones'); dlg.get_by_label('Vence el', exact=True).fill(TODAY_PLUS_5)
        dlg.get_by_label('Fundamento (norma o resolución y cómputo)', exact=True).fill('Art. 554 CPC: 3 días')
        dlg.get_by_label('Responsable', exact=True).select_option(label='María Cárdenas · Gerente')
        assert_aligned(dlg, 'Registrar notificación'); dlg.screenshot(path=str(ROOT / 'apps/web/screenshots/form-notificacion.png'))
        dlg.get_by_role('button', name='Registrar').click()
        dl = page.locator('.deadline-item').filter(has_text='Absolver excepciones'); expect(dl).to_contain_text('Vigente'); expect(dl.locator('.deadline-days')).to_contain_text('5')
        expect(page.locator('.list-item').filter(has_text='Resolución 2: admite la demanda')).to_contain_text('1 plazo(s)')
        page.screenshot(path=str(ROOT / 'apps/web/screenshots/plazos.png'))
        page.get_by_role('tab', name='Audiencias').click(); page.get_by_role('button', name='Programar').click(); dlg = page.locator('dialog[open]')
        dlg.get_by_label('Audiencia o diligencia', exact=True).fill('Audiencia única'); dlg.get_by_label('Fecha y hora', exact=True).fill(TODAY_PLUS_5 + 'T10:30'); dlg.get_by_role('button', name='Programar').click()
        expect(page.locator('.list-item').filter(has_text='Audiencia única')).to_be_visible()
        page.get_by_role('tab', name='Historial').click(); hist = page.locator('.timeline')
        for t in ('Creó el expediente', 'Registró una actuación', 'Creó una tarea', 'Registró un plazo', 'Programó una audiencia'): expect(hist).to_contain_text(t)
        # ---------- Documentos: carga privada, revisión, vista previa, versión, descarga y vínculo ----------
        tmp = ROOT / 'apps/web/screenshots/_tmp'; tmp.mkdir(exist_ok=True)
        good = tmp / 'Demanda.pdf'; good.write_bytes(b'%PDF-1.4' + bytes([10]) + b'1 0 obj << /Type /Catalog >> endobj trailer <<>>' + bytes([10]) + b'%%EOF' + bytes([10]))
        bad = tmp / 'Peligroso.pdf'; bad.write_bytes(b'%PDF-1.4' + bytes([10]) + b'1 0 obj << /OpenAction << /S /JavaScript /JS (app.alert(1)) >> >> endobj' + bytes([10]) + b'%%EOF' + bytes([10]))
        page.goto(case_url); page.get_by_role('tab', name='Documentos').click(); expect(page.get_by_text('Sin documentos')).to_be_visible()
        page.get_by_role('button', name='Subir documento').click(); dlg = page.locator('dialog[open]')
        dlg.get_by_label('Archivo', exact=True).set_input_files(str(bad)); dlg.get_by_role('button', name='Subir y revisar').click()
        expect(dlg.get_by_role('alert')).to_contain_text('contenido activo')
        dlg.get_by_label('Archivo', exact=True).set_input_files(str(good)); dlg.get_by_label('Nombre del documento (opcional)', exact=True).fill('Demanda presentada')
        dlg.get_by_role('button', name='Subir y revisar').click()
        dlg = page.locator('dialog[open]'); expect(dlg.get_by_role('heading', name='Revisa antes de incorporar')).to_be_visible()
        expect(dlg.locator('iframe.doc-preview')).to_have_count(1); expect(dlg).to_contain_text('Sin contenido activo')
        page.screenshot(path=str(ROOT / 'apps/web/screenshots/documento-revision.png'))
        dlg.get_by_role('button', name='Incorporar al expediente').click(); expect(dlg.get_by_role('heading', name='Revisa antes de incorporar')).to_be_visible()  # sin la casilla no se incorpora
        dlg.get_by_label('Revisé el archivo y el destino es el correcto').check(); dlg.get_by_role('button', name='Incorporar al expediente').click()
        doc = page.locator('.doc-item').filter(has_text='Demanda presentada'); expect(doc).to_contain_text('PDF')
        with page.expect_download() as dl: doc.get_by_role('button', name='Descargar Demanda presentada').click()
        assert dl.value.suggested_filename == 'Demanda presentada.pdf', dl.value.suggested_filename
        assert Path(dl.value.path()).read_bytes() == good.read_bytes(), 'La descarga no coincide con el archivo subido'
        doc.get_by_role('button', name='Nueva versión de Demanda presentada').click(); dlg = page.locator('dialog[open]')
        dlg.get_by_label('Archivo', exact=True).set_input_files(str(good)); dlg.get_by_role('button', name='Subir y revisar').click()
        dlg = page.locator('dialog[open]'); dlg.get_by_label('Revisé el archivo y el destino es el correcto').check(); dlg.get_by_role('button', name='Incorporar al expediente').click()
        expect(doc).to_contain_text('Versión 2')
        doc.get_by_role('button', name='Versiones de Demanda presentada').click(); expect(page.locator('dialog[open] .list-item')).to_have_count(2); page.locator('dialog[open]').get_by_role('button', name='Cerrar', exact=True).click()
        page.screenshot(path=str(ROOT / 'apps/web/screenshots/documentos.png'))
        page.get_by_role('tab', name='Actuaciones').click(); page.get_by_role('button', name='Registrar actuación').click(); dlg = page.locator('dialog[open]')
        dlg.get_by_label('Título', exact=True).fill('Se adjunta demanda'); dlg.get_by_label('Descripción', exact=True).fill('Copia de la demanda presentada.')
        dlg.get_by_label('Documento relacionado (opcional)', exact=True).select_option(label='Demanda presentada · PDF'); dlg.get_by_role('button', name='Registrar').click()
        expect(page.locator('.timeline-item').filter(has_text='Se adjunta demanda')).to_contain_text('Documento: Demanda presentada')
        for f in (good, bad): f.unlink()
        tmp.rmdir()
        # ---------- Finanzas: honorario, cuotas, pagos, gastos, cobro con comprobante, resumen y cobranza ----------
        page.get_by_role('tab', name='Honorarios y gastos').click(); expect(page.get_by_text('Sin honorario pactado')).to_be_visible()
        page.get_by_role('button', name='Pactar honorario').click(); dlg = page.locator('dialog[open]')
        dlg.get_by_label('Monto fijo (opcional)', exact=True).fill('3,000'); dlg.get_by_label('Porcentaje de éxito (opcional)', exact=True).fill('10')
        dlg.get_by_label('Condición de éxito (opcional)', exact=True).fill('sentencia favorable'); assert_aligned(dlg, 'Pactar honorario'); dlg.get_by_role('button', name='Guardar honorario').click()
        expect(page.locator('.fee-terms')).to_contain_text('3,000.00'); expect(page.locator('.fee-terms')).to_contain_text('10 %')
        for kind, amount, due in (('anticipo', '1000', ''), ('cuota', '1000', TODAY_MINUS_3), ('hito', '1000', TODAY_PLUS_5)):
            page.get_by_role('button', name='Agregar cuota').click(); dlg = page.locator('dialog[open]')
            dlg.get_by_label('Tipo', exact=True).select_option(kind); dlg.get_by_label('Importe (S/)', exact=True).fill(amount)
            if due: dlg.get_by_label('Vence el (opcional)', exact=True).fill(due)
            dlg.get_by_role('button', name='Agregar cuota').click(); expect(dlg).to_be_hidden()
        page.get_by_role('button', name='Registrar pago de Anticipo').click(); dlg = page.locator('dialog[open]')
        expect(dlg.get_by_label('Importe (S/)', exact=True)).to_have_value('1000.00'); dlg.get_by_label('Medio o referencia', exact=True).fill('Transferencia BCP 001')
        dlg.get_by_role('button', name='Registrar pago').click()
        tiles = page.locator('.money-tiles').first; expect(tiles).to_contain_text('Cobrado'); expect(tiles).to_contain_text('1,000.00'); expect(tiles.locator('.late')).to_contain_text('1,000.00')
        expect(page.locator('.list-item').filter(has_text='Cuota').first).to_contain_text('Vencida')
        page.get_by_role('button', name='Registrar gasto').click(); dlg = page.locator('dialog[open]')
        dlg.get_by_label('Descripción', exact=True).fill('Tasa por ofrecimiento de pruebas'); dlg.get_by_label('Importe', exact=True).fill('80')
        assert_aligned(dlg, 'Registrar gasto'); dlg.get_by_role('button', name='Registrar gasto').click()
        cost = page.locator('.cost-item').filter(has_text='Tasa por ofrecimiento de pruebas'); expect(cost).to_contain_text('Por cobrar al cliente')
        cost.get_by_role('checkbox').check(); page.get_by_role('button', name='Preparar cobro').click(); page.locator('dialog[open]').get_by_role('button', name='Preparar cobro').click()
        expect(cost).to_contain_text('En cobro'); page.get_by_role('button', name='Registrar comprobante').click(); dlg = page.locator('dialog[open]')
        dlg.get_by_label('Número', exact=True).fill('F001-000123'); dlg.get_by_role('button', name='Registrar comprobante').click()
        bill = page.locator('.list-item').filter(has_text='Factura F001-000123'); expect(bill).to_contain_text('Por cobrar')
        bill.get_by_role('button', name='Registrar abono').click(); dlg = page.locator('dialog[open]'); dlg.get_by_label('Medio o referencia', exact=True).fill('Yape'); dlg.get_by_role('button', name='Registrar abono').click()
        expect(bill).to_contain_text('Pagado')
        page.screenshot(path=str(ROOT / 'apps/web/screenshots/honorarios.png'), full_page=True)
        page.get_by_role('link', name='Resumen').click(); expect(page.get_by_role('heading', name='Resumen financiero')).to_be_visible()
        big = page.locator('.money-tiles.big'); expect(big).to_contain_text('Honorarios por cobrar'); expect(big.locator('.late')).to_contain_text('1,000.00')
        expect(page.locator('.project-table')).to_contain_text('Cobro de facturas impagas')
        page.screenshot(path=str(ROOT / 'apps/web/screenshots/finanzas-resumen.png'))
        page.get_by_role('link', name='Cobranza').click(); page.get_by_role('button', name='Solo vencidas').click()
        due = page.locator('.list-item').filter(has_text='Cuota'); expect(due).to_have_count(1); due.get_by_role('button', name=re.compile('^Registrar pago')).click()
        dlg = page.locator('dialog[open]'); dlg.get_by_label('Medio o referencia', exact=True).fill('Efectivo, recibo 0012'); dlg.get_by_role('button', name='Registrar pago').click()
        expect(page.get_by_text('Sin cuotas vencidas')).to_be_visible()
        # ---------- Portal: acceso del cliente, publicar actuación y documento ----------
        page.get_by_role('link', name='Clientes').click(); page.get_by_role('link', name='Comercial Andina SAC').first.click()
        page.get_by_role('button', name='Dar acceso al portal').click(); dlg = page.locator('dialog[open]')
        dlg.get_by_label('Nombre de la persona', exact=True).fill('Rosa Andina'); dlg.get_by_label('Correo', exact=True).fill('rosa@andina.pe')
        dlg.get_by_role('button', name='Dar acceso y generar enlace').click()
        dlg = page.locator('dialog[open]'); expect(dlg.get_by_role('heading', name='Enlace de acceso listo')).to_be_visible(); expect(dlg.locator('.access-link')).to_contain_text('type=invite')
        page.screenshot(path=str(ROOT / 'apps/web/screenshots/enlace-acceso.png')); dlg.get_by_role('button', name='Listo').click()
        expect(page.locator('.card').filter(has_text='Acceso al portal')).to_contain_text('rosa@andina.pe')
        page.goto(case_url); page.get_by_role('tab', name='Actuaciones').click(); page.locator('.timeline-item').filter(has_text='Se adjunta demanda').get_by_role('button', name='Publicar al cliente').click()
        dlg = page.locator('dialog[open]'); expect(dlg.get_by_label('Rosa Andina')).to_be_checked(); dlg.get_by_role('button', name='Publicar').click(); expect(dlg).to_be_hidden()
        page.get_by_role('tab', name='Documentos').click(); page.get_by_role('button', name='Publicar al cliente Demanda presentada').click()
        dlg = page.locator('dialog[open]'); dlg.get_by_role('button', name='Publicar').click(); expect(dlg).to_be_hidden()
        pubs = page.locator('.card').filter(has_text='Publicado al cliente'); expect(pubs.locator('.list-item')).to_have_count(2); expect(pubs).to_contain_text('Para Rosa Andina')
        page.get_by_role('link', name='Agenda').click(); page.get_by_role('button', name='Todo el estudio').click()
        for t in ('Preparar anexos', 'Absolver excepciones', 'Audiencia única', '10:30'): expect(page.locator('#content')).to_contain_text(t)
        page.screenshot(path=str(ROOT / 'apps/web/screenshots/agenda.png'))
        page.get_by_role('link', name='Casillas electrónicas').click(); page.get_by_role('button', name='Nueva casilla').click(); dlg = page.locator('dialog[open]')
        dlg.get_by_label('Nombre de la casilla', exact=True).fill('SINOE María Cárdenas'); dlg.get_by_role('button', name='Registrar casilla').click()
        box = page.locator('.list-item').filter(has_text='SINOE María Cárdenas'); expect(box).to_contain_text('Pendiente de revisar hoy')
        box.get_by_role('button', name='Confirmar revisión de hoy').click(); dlg = page.locator('dialog[open]'); dlg.get_by_label('Notificaciones nuevas', exact=True).fill('2'); dlg.get_by_role('button', name='Confirmar revisión').click()
        expect(box).to_contain_text('Revisada hoy · 2 notificación(es)')
        for path in ('/finanzas', '/cobranza', case_url.replace(WEB, '') + '?tab=finanzas', '/agenda', '/casillas', '/clientes', '/casos', '/expedientes', case_url.replace(WEB, ''), case_url.replace(WEB, '') + '?tab=plazos', case_url.replace(WEB, '') + '?tab=tareas'):
            page.goto(WEB + path); page.locator('h1').wait_for(); no_overflow(page, path)
        page.set_viewport_size({'width': 390, 'height': 844}); page.goto(WEB + '/casos'); page.locator('h1').wait_for()
        page.screenshot(path=str(ROOT / 'apps/web/screenshots/casos-movil.png'))
        page.get_by_role('button', name='Abrir menú').click(); expect(page.locator('#sidebar')).to_be_visible()
        page.get_by_role('link', name='Expedientes').click(); expect(page.get_by_role('heading', name='Expedientes', exact=True)).to_be_visible()
        page.set_viewport_size({'width': 1440, 'height': 900})

        # ---------- Sesión vencida ----------
        ctx.clear_cookies(); page.get_by_role('link', name='Clientes').click()
        expect(page.get_by_text('Tu sesión terminó')).to_be_visible()
        expect(page.get_by_role('heading', name='Entrar al estudio')).to_be_visible()
        ctx.close()

        # ---------- Abogado: solo su ámbito, sin alta de clientes ni gestión de accesos ----------
        ctx = browser.new_context(viewport={'width': 1440, 'height': 900}); ctx.add_cookies(cookies('lawyer')); page = ctx.new_page(); watch(page)
        page.goto(WEB + '/expedientes'); expect(page.locator('.project-table tbody tr')).to_have_count(1)
        expect(page.get_by_text('Expedientes en los que tienes acceso vigente.')).to_be_visible()
        page.get_by_role('link', name='Clientes').click(); expect(page.get_by_role('button', name='Nuevo cliente')).to_have_count(0)
        page.goto(case_url); page.get_by_role('tab', name='Equipo y permisos').click()
        expect(page.get_by_text('Solo quien gestiona accesos del expediente ve y cambia los permisos individuales.')).to_be_visible()
        expect(page.get_by_role('button', name='Transferir responsable')).to_have_count(0)
        expect(page.get_by_role('link', name='Cobranza')).to_have_count(0)
        page.get_by_role('tab', name='Honorarios y gastos').click(); expect(page.get_by_text('Los importes del expediente los ve gerencia')).to_be_visible()
        expect(page.locator('#content')).not_to_contain_text('3,000.00')
        page.get_by_role('button', name='Registrar gasto').click(); dlg = page.locator('dialog[open]')
        dlg.get_by_label('Descripción', exact=True).fill('Copias certificadas'); dlg.get_by_label('Importe', exact=True).fill('15.50'); dlg.get_by_role('button', name='Registrar gasto').click()
        expect(page.get_by_text('Gasto registrado: gerencia lo aprobará')).to_be_visible()
        page.goto(WEB + '/finanzas'); expect(page.locator('.state-box.error, [role=alert]').first).to_be_visible()
        ctx.close()

        # ---------- Enlace de acceso: crear contraseña y entrar al portal ----------
        ctx = browser.new_context(viewport={'width': 1440, 'height': 900}); page = ctx.new_page(); watch(page)
        page.route(WEB + '/auth/supabase/config', lambda r: r.fulfill(json={'url': SUPA, 'publishableKey': 'pk_test'}))
        def exchange_client(route):
            got = json.loads(urllib.request.urlopen(f'http://127.0.0.1:{API_PORT + 1}/session/rosa%40andina.pe').read())
            ctx.add_cookies([{'name': k, 'value': v, 'url': WEB} for k, v in (p.split('=', 1) for p in got['cookie'].split('; '))]); route.fulfill(json={'ok': True})
        page.route(WEB + '/auth/supabase/exchange', exchange_client)
        def supa_link(route):
            r = route.request; path = r.url.split(SUPA, 1)[1].split('?')[0]; body = json.loads(r.post_data) if r.post_data else {}
            cors = {'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': '*'}
            if r.method == 'OPTIONS': return route.fulfill(status=204, headers=cors)
            if path == '/auth/v1/user' and r.method == 'PUT': return route.fulfill(json={'email': 'rosa@andina.pe'}, headers=cors) if body.get('password') == 'ClaveNueva2026' else route.fulfill(status=422, json={'msg': 'weak'}, headers=cors)
            if path == '/auth/v1/token': return route.fulfill(json={'access_token': 'cli', 'user': {'factors': []}}, headers=cors)
            route.fulfill(status=404, json={}, headers=cors)
        page.route(SUPA + '/**', supa_link)
        page.goto(WEB + '/#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired')
        expect(page.get_by_role('alert')).to_contain_text('El enlace venció o ya se usó')
        page.goto('about:blank'); page.goto(WEB + '/#access_token=inv&type=invite'); expect(page.get_by_role('heading', name='Bienvenida o bienvenido a LeixDei')).to_be_visible()
        assert '#access_token' not in page.url, 'El token debe salir de la barra de direcciones'
        page.get_by_label('Contraseña nueva', exact=True).fill('ClaveNueva2026'); page.get_by_label('Repite la contraseña', exact=True).fill('Otra1234')
        page.get_by_role('button', name='Guardar y entrar').click(); expect(page.get_by_role('alert')).to_contain_text('no coinciden')
        page.get_by_label('Repite la contraseña', exact=True).fill('ClaveNueva2026'); page.get_by_role('button', name='Guardar y entrar').click()
        expect(page.get_by_role('heading', name='Mis expedientes', exact=True)).to_be_visible()
        page.get_by_role('link', name=re.compile('Cobro de facturas impagas')).click()
        feed = page.locator('.timeline'); expect(feed).to_contain_text('Se adjunta demanda'); expect(feed).to_contain_text('Copia de la demanda presentada.')
        expect(feed).not_to_contain_text('Se presentó la demanda de obligación')
        with page.expect_download() as dl: page.get_by_role('button', name='Descargar documento (versión 2)').click()
        assert dl.value.suggested_filename.startswith('Demanda presentada'), dl.value.suggested_filename
        page.screenshot(path=str(ROOT / 'apps/web/screenshots/portal-cliente.png'))
        page.goto(WEB + '/clientes'); expect(page.get_by_role('heading', name='Página no encontrada')).to_be_visible()
        ctx.close()

        # ---------- Gerencia: vista rápida del expediente (panel lateral) ----------
        ctx = browser.new_context(viewport={'width': 1440, 'height': 900}); ctx.add_cookies(cookies('manager')); page = ctx.new_page(); watch(page)
        page.goto(WEB + '/expedientes'); quick = page.get_by_role('button', name=re.compile('^Vista rápida de '))
        expect(quick.first).to_be_visible(); total = quick.count()
        quick.first.click(); panel = page.get_by_role('dialog', name='Vista rápida del expediente')
        expect(panel.locator('.panel-head h2')).to_be_visible(); expect(panel.locator('.panel-pager')).to_contain_text(f'1 / {total}')
        first = panel.locator('.panel-head h2').inner_text(); assert page.url.endswith('/expedientes'), page.url
        panel.get_by_role('tab', name='Honorarios y gastos').click(); expect(panel.locator('.panel-content .card').first).to_be_visible()
        panel.get_by_role('tab', name='Tareas').click(); expect(panel.locator('.panel-content')).to_contain_text(re.compile('Tarea|tarea'))
        if total >= 2:
            panel.get_by_role('button', name='Expediente siguiente').click(); expect(panel.locator('.panel-pager')).to_contain_text(f'2 / {total}')
            expect(panel.locator('.panel-head h2')).not_to_have_text(first); expect(panel.get_by_role('tab', name='Tareas')).to_have_attribute('aria-selected', 'true')
        else:
            expect(panel.get_by_role('button', name='Expediente siguiente')).to_be_disabled(); expect(panel.get_by_role('button', name='Expediente anterior')).to_be_disabled()
        page.screenshot(path=str(ROOT / 'apps/web/screenshots/vista-rapida.png'))
        page.keyboard.press('Escape'); expect(page.locator('.side-panel.open')).to_have_count(0)
        quick.first.click(); panel.get_by_role('link', name='Ficha completa →').click()
        expect(page).to_have_url(re.compile(r'/expedientes/[^/?]+')); expect(page.locator('.side-panel.open')).to_have_count(0)
        for path in ('/agenda?todo=1&rango=mes', '/finanzas', '/cobranza', '/clientes', '/casos'):
            page.goto(WEB + path); page.wait_for_load_state('networkidle')
            if quick.count():
                quick.first.click(); expect(panel.locator('.panel-head h2')).to_be_visible(); page.get_by_role('button', name='Cerrar vista rápida').click()
        page.goto(WEB + '/expedientes'); quick.first.click(); expect(panel.locator('.panel-head h2')).to_be_visible()
        for w in (360, 768):
            page.set_viewport_size({'width': w, 'height': 900}); page.wait_for_timeout(250)
            assert page.evaluate('document.documentElement.scrollWidth <= innerWidth'), ('vista rápida', w)
        page.screenshot(path=str(ROOT / 'apps/web/screenshots/vista-rapida-movil.png'))
        ctx.close()

        # ---------- Superadmin: personal del estudio ----------
        ctx = browser.new_context(viewport={'width': 1440, 'height': 900}); ctx.add_cookies(cookies('admin')); page = ctx.new_page(); watch(page)
        page.goto(WEB + '/personal'); expect(page.get_by_role('heading', name='Personal del estudio')).to_be_visible()
        page.get_by_role('button', name='Agregar persona').click(); dlg = page.locator('dialog[open]')
        dlg.get_by_label('Nombre y apellido', exact=True).fill('Jorge Nuevo'); dlg.get_by_label('Correo', exact=True).fill('jorge@estudio.pe')
        dlg.get_by_label('Perfil', exact=True).select_option('lawyer'); assert_aligned(dlg, 'Agregar persona'); dlg.get_by_role('button', name='Agregar y generar enlace').click()
        dlg = page.locator('dialog[open]'); expect(dlg.locator('.access-link')).to_contain_text('type=invite'); dlg.get_by_role('button', name='Listo').click()
        row = page.locator('.list-item').filter(has_text='jorge@estudio.pe'); expect(row).to_contain_text('Abogado')
        row.get_by_role('button', name='Cambiar perfil de Jorge Nuevo').click(); dlg = page.locator('dialog[open]'); dlg.get_by_label('Nuevo perfil', exact=True).select_option('assistant'); dlg.get_by_role('button', name='Cambiar perfil').click()
        expect(row).to_contain_text('Asistente')
        row.get_by_role('button', name='Desactivar Jorge Nuevo').click(); page.locator('dialog[open]').get_by_role('button', name='Desactivar').click()
        expect(row).to_contain_text('Desactivada'); expect(page.locator('.card').filter(has_text='Cuentas de clientes')).to_contain_text('rosa@andina.pe')
        page.screenshot(path=str(ROOT / 'apps/web/screenshots/personal.png'))
        no_overflow(page, '/personal'); ctx.close()

        # ---------- Cliente: portal, sin cartera interna ----------
        ctx = browser.new_context(viewport={'width': 1440, 'height': 900}); ctx.add_cookies(cookies('client')); page = ctx.new_page(); watch(page)
        page.goto(WEB + '/'); expect(page.get_by_role('heading', name='Mis expedientes', exact=True)).to_be_visible()
        expect(page.get_by_role('link', name='Clientes')).to_have_count(0)
        page.goto(WEB + '/casos'); expect(page.get_by_role('heading', name='Página no encontrada')).to_be_visible()
        ctx.close()
        browser.close()
    assert not errors, errors
    print('PASS: web etapas 1 a 4 — personal (alta con enlace, perfil, desactivar), portal (acceso, publicar, crear contraseña, ver y descargar), finanzas (honorario, cuotas, pagos, gastos, comprobante, abonos, resumen, cobranza, gasto de abogado sin ver importes), documentos (carga, revisión, versiones, descarga), agenda, casillas, actuaciones, tareas, plazos, audiencias, historial; acceso con MFA, clientes, casos, expedientes, equipo/permisos, traspaso, estados, conflicto de versión, filtros en URL, perfiles, sesión vencida, 360/768/1440, sin errores de navegador.')
finally:
    for proc in (web, api):
        # En Windows npx abre un proceso hijo: se cierra todo el árbol.
        if os.name == 'nt': subprocess.run(['taskkill', '/T', '/F', '/PID', str(proc.pid)], capture_output=True)
        else: proc.terminate()
        try: proc.wait(timeout=10)
        except Exception: proc.kill()
