import {test} from 'node:test';
import assert from 'node:assert/strict';
import {setup,api} from './support.js';
test('directorio del personal: nombres y perfiles de cuentas internas activas, sin correos ni clientes (R01 R05)',async()=>{
 const x=await setup();try{
  await x.db.query('UPDATE users SET active=false WHERE id=$1',[x.users.otherLawyer.id]);
  for(const actor of ['lawyer','assistant','manager']){
   const page=(await api(x,'get','/staff',actor).expect(200)).body;
   assert.deepEqual(page.items.map((u:any)=>u.name).sort(),['admin','assistant','lawyer','manager']);
   for(const u of page.items){assert.deepEqual(Object.keys(u).sort(),['id','name','role']);}
  }
  await api(x,'get','/staff','client').expect(403);
  const limited=(await api(x,'get','/staff?limit=2','lawyer').expect(200)).body;assert.equal(limited.items.length,2);assert.ok(limited.nextCursor);
 } finally {await x.close();}
});
