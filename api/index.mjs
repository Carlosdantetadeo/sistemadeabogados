// Proyecto único en Vercel (leixdei-app): esta función corre la API (NestJS) y la app web se sirve como archivos
// estáticos del mismo proyecto. Las rutas /api, /auth, /mcp, /oauth, /.well-known, /internal y /healthz llegan aquí por
// las reescrituras de vercel.json; la ruta original se conserva en req.url.
import {Postgres} from '../apps/api/dist/db.js';
import {Runtime} from '../apps/api/dist/runtime.js';
import {S3Storage} from '../apps/api/dist/storage.js';
import {createApp} from '../apps/api/dist/http-app.js';

let server;
async function boot(){
 if(!process.env.APP_ORIGIN)throw new Error('APP_ORIGIN is required');
 const app=await createApp(new Runtime(new Postgres(),new S3Storage()));
 await app.init();
 return app.getHttpAdapter().getInstance();
}
export default async function handler(req,res){
 try{server??=boot();return (await server)(req,res);}
 catch(error){
  server=undefined;
  console.error(JSON.stringify({code:'BOOT_FAILED',type:error instanceof Error?error.name:'Error'}));
  res.statusCode=503;res.setHeader('Content-Type','application/json');res.setHeader('Cache-Control','no-store');
  res.end(JSON.stringify({code:'SERVICE_UNAVAILABLE',message:'El servicio no está disponible. Inténtalo en un momento.'}));
 }
}
