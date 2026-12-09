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
        page.goto(WEB + '/casos')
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
        expect(page.get_by_role('heading', name='Casos', exact=True)).to_be_visible()
        expect(page.locator('.sidebar')).to_contain_text('María Cárdenas')
        expect(page.locator('.sidebar')).to_contain_text('Gerente')
        expect(page.get_by_text('Aún no hay casos')).to_be_visible()
        nav = page.locator('nav[aria-label="Navegación principal"]').inner_text()
        assert [x.strip() for x in nav.split('\n') if x.strip()] == ['CARTERA', 'Clientes', 'Casos', 'Expedientes'] or 'Cartera' in nav, nav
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
        for path in ('/clientes', '/casos', '/expedientes', case_url.replace(WEB, '')):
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
        ctx.close()

        # ---------- Cliente: portal, sin cartera interna ----------
        ctx = browser.new_context(viewport={'width': 1440, 'height': 900}); ctx.add_cookies(cookies('client')); page = ctx.new_page(); watch(page)
        page.goto(WEB + '/'); expect(page.get_by_role('heading', name='Mis expedientes', exact=True)).to_be_visible()
        expect(page.get_by_role('link', name='Clientes')).to_have_count(0)
        page.goto(WEB + '/casos'); expect(page.get_by_role('heading', name='Página no encontrada')).to_be_visible()
        ctx.close()
        browser.close()
    assert not errors, errors
    print('PASS: web etapa 1 — acceso con MFA, clientes, casos, expedientes, equipo/permisos, traspaso, estados, conflicto de versión, filtros en URL, perfiles, sesión vencida, 360/768/1440, sin errores de navegador.')
finally:
    for proc in (web, api):
        # En Windows npx abre un proceso hijo: se cierra todo el árbol.
        if os.name == 'nt': subprocess.run(['taskkill', '/T', '/F', '/PID', str(proc.pid)], capture_output=True)
        else: proc.terminate()
        try: proc.wait(timeout=10)
        except Exception: proc.kill()
