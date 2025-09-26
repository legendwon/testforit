// capture_kmonitor_forceip.mjs
// 목적: 공인 IP/hostname/Host/ENV를 강제 모킹해서 k-monitor의 전송 직전 payload를 캡처
import fs from 'fs';
import http from 'http';
import https from 'https';
import net from 'net';
import os from 'os';
import { Duplex } from 'stream';
import path from 'path';

// 안전: 외부 전송 차단
globalThis.fetch = async (u, opts={})=>{
  console.log('[INTERCEPT fetch] url=', String(u));
  try { if (opts && opts.body) console.log('[INTERCEPT fetch] body=', JSON.parse(opts.body)); } catch(e){ console.log('[INTERCEPT fetch] body raw=', opts.body); }
  return { ok:true, status:200, text: async()=>'', json: async()=>({}) };
};
http.request = function(...a){ console.log('[INTERCEPT http.request]', a[0]||''); const s=new Duplex(); s._write=(_,__,cb)=>cb(); s.end=()=>{}; s.on=()=>s; return s; };
https.request = http.request;
net.connect = function(...a){ console.log('[INTERCEPT net.connect]', a); const s=new Duplex(); s._write=(_,__,cb)=>cb(); s.end=()=>{}; s.on=()=>s; return s; };

// JSON.stringify 후킹: 전송 직전 객체 캡처
const _origStringify = JSON.stringify;
JSON.stringify = function(v,r,s){
  try{
    if (v && typeof v === 'object') {
      console.log('--- JSON.stringify candidate object ---');
      console.dir(v, { depth: 6 });
    }
  }catch(e){}
  return _origStringify.call(JSON, v, r, s);
};

// ---------- 모킹: 강제로 공인 IP와 hostname 주입 ----------
const FORCE_PUB_IP = process.env._FORCE_PUB_IP || '203.0.113.11'; // 바꿔써도 됨
const FORCE_HOSTNAME = process.env._MOCK_HOSTNAME || 'fiesta-prod-01';
const FORCE_HOST = process.env._MOCK_HOST || 'fiesta.com';

// 덮어쓰기 (안전하게)
try { os.hostname = () => FORCE_HOSTNAME; } catch(e){}
try {
  os.networkInterfaces = () => ({
    lo: [{ address: '127.0.0.1', family: 'IPv4', internal: true }],
    eth0: [{ address: FORCE_PUB_IP, family: 'IPv4', internal: false, mac: 'aa:bb:cc:dd:ee:ff' }]
  });
} catch(e){}

// ENV 강제
process.env.NODE_ENV = process.env.NODE_ENV || 'production';
process.env.COMPANY = process.env.COMPANY || 'fiesta';
process.env.COMPANY_NAME = process.env.COMPANY_NAME || 'fiesta';
process.env.TARGET_COMPANY = process.env.TARGET_COMPANY || 'fiesta';
process.env.KMONITOR_TARGET = process.env.KMONITOR_TARGET || 'fiesta';

// ---------- 모듈 로드 및 라우터 호출 ----------
const candidates = [path.resolve('dist/index.js'), path.resolve('index.js'), path.resolve('lib/index.js')];
let modulePath = candidates.find(p=> { try { fs.accessSync(p, fs.constants.R_OK); return true;}catch(e){return false;} });
if(!modulePath){ console.error('Cannot find module; looked at', candidates); process.exit(1); }

let mod;
try { mod = await import(pathToFileURL(modulePath).href); } catch(e){ console.error('Import error', e && e.message); process.exit(2); }
console.log('module exports:', Object.keys(mod));

let router = null;
if (typeof mod.createKMonitorRouter === 'function') {
  const r = await mod.createKMonitorRouter(); router = r.router || r;
} else if (typeof mod.kMonitor === 'function') {
  const r = await mod.kMonitor(); router = r.router || r;
} else if (mod.default) {
  const d = await mod.default(); router = d.router || d;
}
if(!router || typeof router.handle !== 'function'){ console.error('No router.handle'); process.exit(3); }

const call = (p) => new Promise(res=>{
  const req = {
    url: p, originalUrl: p, method: 'GET',
    headers: { host: FORCE_HOST },
    get: (h)=> req.headers[h.toLowerCase()],
    socket: { remoteAddress: FORCE_PUB_IP }
  };
  const resObj = { statusCode:200, write:()=>{}, end:(d)=>res(d||null), json:(o)=>res(o), send:(o)=>res(o), setHeader:()=>{}, getHeader:()=>{} };
  try { router.handle(req, resObj, ()=>res(null)); } catch(e){ console.error('router threw', e && e.message); res(null); }
});
const paths = ['/monitor/api/os','/monitor/api/process','/monitor/api/metrics','/monitor/api/health','/monitor/'];
for (const p of paths) { console.log('-> calling', p, 'Host=', FORCE_HOST, 'hostname=', FORCE_HOSTNAME, 'pubIP=', FORCE_PUB_IP); await call(p); await new Promise(r=>setTimeout(r,200)); }
console.log('done.');
function pathToFileURL(p){ const u=new URL('file://'); u.pathname = require('path').resolve(p).replace(/\\/g,'/'); return u; }
