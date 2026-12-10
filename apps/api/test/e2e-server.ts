// Servidor para pruebas de punta a punta de apps/web: API real sobre PGlite en memoria, migraciones y
// cuentas de prueba. No es para producción. Uso: npx tsx test/e2e-server.ts <puerto> <origen-web>
// Imprime en una línea JSON las cookies de sesión de cada cuenta (todas con MFA ya completado).
import {setup} from './support.js';
import {asUser} from '../src/policy.js';
const port=Number(process.argv[2]||3100),origin=process.argv[3]||'http://127.0.0.1:4173';
const x=await setup();process.env.APP_ORIGIN=origin;
const names:Record<string,string>={admin:'Ana Dueña',manager:'María Cárdenas',lawyer:'Lucía Torres',otherLawyer:'Diego Paredes',assistant:'Paola Díaz',client:'Alejandro García'};
for(const [k,n] of Object.entries(names))await x.db.query('UPDATE users SET name=$1 WHERE id=$2',[n,x.users[k]!.id]);
await x.db.query("INSERT INTO calendars(id,firm_id,name,approved) VALUES(gen_random_uuid(),$1,'Calendario del estudio',true)",[x.firm]);
// Almacenamiento de prueba: la carga directa del navegador (PUT firmado) llega a este servidor y queda en memoria.
// Supabase Auth admin simulado: generate_link devuelve un enlace falso (no se envía correo).
process.env.SUPABASE_URL=process.env.SUPABASE_URL||'https://fake.supabase.test';process.env.SUPABASE_SECRET_KEY='e2e-secret';
const realFetch=globalThis.fetch;globalThis.fetch=(async(url:any,init:any)=>String(url).includes('/auth/v1/admin/generate_link')
 ?new Response(JSON.stringify({action_link:`https://fake.supabase.test/auth/v1/verify?token=e2e&type=${JSON.parse(init.body).type}`}),{status:200}):realFetch(url,init)) as any;
const {createServer}=await import('node:http');const storePort=port+1;
x.storage.uploadForm=async(key:string,mime:string)=>({url:`http://127.0.0.1:${storePort}/${encodeURIComponent(key)}`,method:'PUT',headers:{'Content-Type':mime},fields:{key},expiresAt:new Date(Date.now()+300000).toISOString()});
createServer(async(req,res)=>{
 // Solo pruebas: sesión para una cuenta creada desde la web (simula el intercambio con Supabase tras el enlace).
 if(req.method==='GET'&&req.url?.startsWith('/session/')){const email=decodeURIComponent(req.url.slice(9));const row=(await x.db.query('SELECT * FROM users WHERE email=$1',[email])).rows[0];
  if(!row){res.writeHead(404).end();return;}const s=await x.db.transaction(sql=>x.runtime.auth.createSession(sql,asUser(row),false));res.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify({cookie:`session=${s.session}; csrf=${s.csrf}`}));return;}
 res.setHeader('Access-Control-Allow-Origin',origin);res.setHeader('Access-Control-Allow-Methods','PUT');res.setHeader('Access-Control-Allow-Headers','Content-Type');
 if(req.method==='OPTIONS'){res.writeHead(204).end();return;}if(req.method!=='PUT'){res.writeHead(405).end();return;}
 const chunks:Buffer[]=[];req.on('data',c=>chunks.push(c));req.on('end',async()=>{await x.storage.put(decodeURIComponent((req.url||'/').slice(1)),Buffer.concat(chunks),String(req.headers['content-type']||''));res.writeHead(200).end();});
}).listen(storePort,'127.0.0.1');
await x.app.listen(port,'127.0.0.1');
console.log(JSON.stringify({ready:true,port,sessions:Object.fromEntries(Object.entries(x.sessions).map(([k,s])=>[k,{cookie:s.cookie}])),users:Object.fromEntries(Object.entries(x.users).map(([k,u])=>[k,u.id]))}));
process.on('SIGTERM',async()=>{await x.close();process.exit(0);});
