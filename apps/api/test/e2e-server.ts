// Servidor para pruebas de punta a punta de apps/web: API real sobre PGlite en memoria, migraciones y
// cuentas de prueba. No es para producción. Uso: npx tsx test/e2e-server.ts <puerto> <origen-web>
// Imprime en una línea JSON las cookies de sesión de cada cuenta (todas con MFA ya completado).
import {setup} from './support.js';
const port=Number(process.argv[2]||3100),origin=process.argv[3]||'http://127.0.0.1:4173';
const x=await setup();process.env.APP_ORIGIN=origin;
const names:Record<string,string>={admin:'Ana Dueña',manager:'María Cárdenas',lawyer:'Lucía Torres',otherLawyer:'Diego Paredes',assistant:'Paola Díaz',client:'Alejandro García'};
for(const [k,n] of Object.entries(names))await x.db.query('UPDATE users SET name=$1 WHERE id=$2',[n,x.users[k]!.id]);
await x.db.query("INSERT INTO calendars(id,firm_id,name,approved) VALUES(gen_random_uuid(),$1,'Calendario del estudio',true)",[x.firm]);
await x.app.listen(port,'127.0.0.1');
console.log(JSON.stringify({ready:true,port,sessions:Object.fromEntries(Object.entries(x.sessions).map(([k,s])=>[k,{cookie:s.cookie}])),users:Object.fromEntries(Object.entries(x.users).map(([k,u])=>[k,u.id]))}));
process.on('SIGTERM',async()=>{await x.close();process.exit(0);});
