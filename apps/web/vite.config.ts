import {defineConfig} from 'vite';
import react from '@vitejs/plugin-react';

// En desarrollo, /api, /auth y /healthz van a la API local (o a VITE_API_PROXY). En Vercel lo hacen las reescrituras de vercel.json.
const target = process.env.VITE_API_PROXY || 'http://localhost:3000';
export default defineConfig({
  plugins: [react()],
  server: {proxy: {'/api': target, '/auth': target, '/healthz': target}},
  build: {sourcemap: false, target: 'es2022'}
});
