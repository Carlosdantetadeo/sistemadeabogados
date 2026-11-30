"""One-time addition of task T29 (R23 Honorarios y pagos de clientes) to the traceability matrix."""
from copy import deepcopy
from datetime import datetime
from pathlib import Path
from shutil import copy2
from zipfile import ZipFile
from lxml import etree as E

root=Path(__file__).resolve().parents[1];path=root/'SpecKit_Firma_Legal_Unificado_v2.docx'
ns={'w':'http://schemas.openxmlformats.org/wordprocessingml/2006/main'}
with ZipFile(path) as z:parts=[(i,z.read(i.filename)) for i in z.infolist()]
doc=E.fromstring(next(b for i,b in parts if i.filename=='word/document.xml'))
body=doc.find('w:body',ns)
children=list(body)
def content(node):return ''.join(node.xpath('.//w:t/text()',namespaces=ns)).strip()
assert not any('T29' in content(c) for c in children if c.tag==f'{{{ns["w"]}}}tbl'), 'Already applied'

def set_row(row,values):
    cells=row.findall('w:tc',ns)
    assert len(cells)==len(values)
    for cell,value in zip(cells,values):
        ps=cell.findall('w:p',ns)
        runs=ps[0].findall('w:r',ns)
        runs[0].find('w:t',ns).text=value
        for r in runs[1:]:ps[0].remove(r)
        for p in ps[1:]:cell.remove(p)

tasks_tbl=children[258]
assert content(tasks_tbl.findall('w:tr',ns)[0])=='IDTrabajo y dependenciasRequisitos y aceptación'
last_task_row=tasks_tbl.findall('w:tr',ns)[-1]
assert content(last_task_row).startswith('T28')
new_task_row=deepcopy(last_task_row)
set_row(new_task_row,['T29','Honorario pactado por expediente, cuotas, anticipos, bono de éxito con segunda aprobación y recibos con reversión, módulo separado de costos y facturación. T17.','R23; A41 A42 A43 A44'])
last_task_row.addnext(new_task_row)

coverage_tbl=children[261]
assert content(coverage_tbl.findall('w:tr',ns)[0])=='RequisitoEscenarios principalesTareas responsables'
last_cov_row=coverage_tbl.findall('w:tr',ns)[-1]
assert content(last_cov_row).startswith('R22')
new_cov_row=deepcopy(last_cov_row)
set_row(new_cov_row,['R23 Honorarios y pagos de clientes','A41 A42 A43 A44','T29'])
last_cov_row.addnext(new_cov_row)

verif_p=children[263]
assert content(verif_p).startswith('La constitución se verifica')
runs=verif_p.findall('w:r',ns)
old='C02 y C07 con R07 y R08;'
new='C02 y C07 con R07, R08 y R23;'
found=False
for r in runs:
    t=r.find('w:t',ns)
    if t is not None and t.text and old in t.text:
        t.text=t.text.replace(old,new);found=True;break
assert found,'verification sentence not found'

backup=root/f'backups/SpecKit_Firma_Legal_Unificado_v2_antes_tarea_honorarios_{datetime.now():%Y%m%d_%H%M%S}.docx'
assert not backup.exists();copy2(path,backup)
tmp=path.with_suffix('.updated.docx')
with ZipFile(tmp,'w') as z:
    for i,b in parts:z.writestr(i,E.tostring(doc,encoding='UTF-8',xml_declaration=True,standalone=True) if i.filename=='word/document.xml' else b)
with ZipFile(tmp) as z:assert z.testzip() is None
tmp.replace(path)
print('T29 added to the traceability matrix for R23; coverage table and constitution verification updated. Original Word backed up.')
