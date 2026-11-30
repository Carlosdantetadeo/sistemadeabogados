"""One-time addition of FeeAgreement/FeeInstallment/FeeReceipt to the data model table and
server invariants (section 7), completing T29/R23 per constitution C11."""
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
assert not any('FeeAgreement' in content(c) for c in children if c.tag==f'{{{ns["w"]}}}tbl'), 'Already applied'

def set_row(row,values):
    cells=row.findall('w:tc',ns)
    assert len(cells)==len(values)
    for cell,value in zip(cells,values):
        ps=cell.findall('w:p',ns)
        runs=ps[0].findall('w:r',ns)
        runs[0].find('w:t',ns).text=value
        for r in runs[1:]:ps[0].remove(r)
        for p in ps[1:]:cell.remove(p)

entity_tbl=children[159]
assert content(entity_tbl.findall('w:tr',ns)[0])=='EntidadCampos y relaciones principales'
last_entity_row=entity_tbl.findall('w:tr',ns)[-1]
assert content(last_entity_row).startswith('AIConfiguration')
new_entity_row=deepcopy(last_entity_row)
set_row(new_entity_row,[
    'FeeAgreement, FeeInstallment y FeeReceipt',
    'Expediente, moneda, monto fijo opcional, condición de éxito en texto libre, porcentaje opcional, estado borrador, pactado o cerrado, creador y versión; cuota con tipo anticipo, cuota, bono de éxito u otro, fecha límite opcional, monto, estado y nota; recibo con fecha, monto, moneda, referencia, registrador y reversión que conserva el original',
])
last_entity_row.addnext(new_entity_row)

last_invariant_p=children[173]
assert content(last_invariant_p).startswith('Una actualización con versión anterior')
new_invariant_p=deepcopy(last_invariant_p)
runs=new_invariant_p.findall('w:r',ns)
runs[0].find('w:t',ns).text=(
    'Un honorario se pacta por expediente, no por proyecto; expedientes distintos de un mismo cliente no comparten '
    'honorario ni lo heredan. Registrar un bono de éxito exige aprobación de una persona económica distinta de quien '
    'lo registró. Un recibo registrado no se edita ni se borra: su corrección crea una reversión que conserva el '
    'original. El saldo del honorario se recalcula desde los recibos vigentes sin mezclar monedas.'
)
for r in runs[1:]:new_invariant_p.remove(r)
last_invariant_p.addnext(new_invariant_p)

backup=root/f'backups/SpecKit_Firma_Legal_Unificado_v2_antes_datamodel_honorarios_{datetime.now():%Y%m%d_%H%M%S}.docx'
assert not backup.exists();copy2(path,backup)
tmp=path.with_suffix('.updated.docx')
with ZipFile(tmp,'w') as z:
    for i,b in parts:z.writestr(i,E.tostring(doc,encoding='UTF-8',xml_declaration=True,standalone=True) if i.filename=='word/document.xml' else b)
with ZipFile(tmp) as z:assert z.testzip() is None
tmp.replace(path)
print('FeeAgreement/FeeInstallment/FeeReceipt added to the data model table; server invariants updated. Original Word backed up.')
