import {test} from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import {setup} from './support.js';
test('APP_ORIGIN admite una lista: cada origen listado puede operar y cualquier otro se rechaza',async()=>{
 const x=await setup();try{
  process.env.APP_ORIGIN='http://localhost:3000, https://app-nueva.example/';
  const s=x.sessions.manager,server=x.app.getHttpServer();
  const post=(origin:string)=>request(server).post('/api/v1/clients').set('Cookie',s.cookie).set('X-CSRF-Token',s.csrf).set('Origin',origin).send({name:'Cliente '+origin,type:'person'});
  await post('http://localhost:3000').expect(201);
  await post('https://app-nueva.example').expect(201);
  const denied=await post('https://otra.example').expect(403);assert.equal(denied.body.code,'INVALID_ORIGIN');
  await request(server).post('/auth/supabase/exchange').set('Origin','https://otra.example').send({accessToken:'x'}).expect(403);
 } finally {process.env.APP_ORIGIN='http://localhost:3000';await x.close();}
});
