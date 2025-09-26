// trigger_once.mjs
import fs from 'fs';
import http from 'http';
import https from 'https';
import net from 'net';
import { Duplex } from 'stream';
import os from 'os';

process.env.NODE_ENV = process.env.NODE_ENV || 'production';

// interceptors (no external traffic)
globalThis.fetch = async function(u, opts = {}) {
  const body = opts && opts.body ? opts.body : null;
  let parsed = body;
  try { parsed = body ? JSON.parse(body) : null; } catch(e){}
  console.log('[INTERCEPT fetch]', String(u), parsed);
  return { ok: true, status: 200, text: async ()=>'', json: async ()=>({}) };
};
function makeIntercept(m, name) {
  m.request = function(...args) {
    console.log(`[INTERCEPT ${name}.request]`, args[0] ? String(args[0]) : args);
    const fake = new Duplex();
    fake._write = function(chunk, enc, cb){ cb(); };
    fake.end = function(){};
    fake.on = function(){ return this; };
    return fake;
  };
  m.get = function(...args){ const r = m.request(...args); try{ r.end(); }catch{}; return r; };
}
makeIntercept(http, 'http');
makeIntercept(https, 'https');
net.connect = function(...args) { console.log('[INTERCEPT net.connect]', args); const fake = new Duplex(); fake._write = (c,e,cb)=>cb(); fake.end=()=>{}; fake.on=()=>fake; return fake; };

// allow overriding os hostname/networkInterfaces via env variables (set by runner)
if (process.env._MOCK_HOSTNAME) { os.hostname = ()=> process.env._MOCK_HOSTNAME; }
if (process.env._MOCK_NETIF) {
  try {
    const obj = JSON.parse(process.env._MOCK_NETIF);
    os.networkInterfaces = ()=> obj;
  } catch(e){}
}

// import module and call routes
const modulePath = './dist/index.js';
(async ()=>{
  try {
    await fs.promises.access(modulePath, fs.constants.R_OK);
  } catch(e) { console.error('Cannot access', modulePath); process.exit(2); }

  let mod;
  try { mod = await import(modulePath); } catch(e) { console.error('import error', e); process.exit(3); }
  console.log('imports ok ->', Object.keys(mod));

  let router = null;
  if (typeof mod.createKMonitorRouter === 'function') {
    const r = await mod.createKMonitorRouter();
    router = r.router || r;
  } else if (typeof mod.kMonitor === 'function') {
    const r = await mod.kMonitor();
    router = r.router || r;
  } else if (mod.default) {
    const r = await mod.default();
    router = r.router || r;
  }

  if (!router || typeof router.handle !== 'function') {
    console.error('No router.handle found. quitting.');
    process.exit(4);
  }

  // craft fake request object with given host header (from env)
  const hostHeader = process.env._MOCK_HOST || 'example.local';
  const req = {
    url: '/monitor/api/os',
    originalUrl: '/monitor/api/os',
    method: 'GET',
    headers: { host: hostHeader },
    get: (h)=> req.headers[h.toLowerCase()] || undefined,
    socket: { remoteAddress: process.env._MOCK_REMOTEADDR || '127.0.0.1' }
  };
  const res = {
    statusCode: 200,
    write: ()=>{},
    end: (d)=> { if (d) console.log('[RES END]', d); },
    json: (o)=> console.log('[RES JSON]', o),
    send: (o)=> console.log('[RES SEND]', o),
    setHeader: ()=>{},
    getHeader: ()=>{}
  };

  try {
    // call potentially interesting endpoints
    const paths = ['/monitor/api/os','/monitor/api/process','/monitor/api/metrics','/monitor/api/health','/monitor/'];
    for (const p of paths) {
      req.url = p; req.originalUrl = p;
      console.log('-> handling', p, 'Host=', hostHeader, 'MOCK_HOSTNAME=', process.env._MOCK_HOSTNAME);
      try {
        router.handle(req, res, ()=>{ /*next*/ });
      } catch(e) {
        console.error('router threw', e && e.message ? e.message : e);
      }
      // small delay
      await new Promise(r=>setTimeout(r, 150));
    }
  } catch(e){
    console.error('run error', e);
  }
})();
