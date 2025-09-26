// inspect_kmonitor_sniff.mjs
// 안전 + JSON.stringify 후킹 + hostname/네트워크/Host/ENV 모킹

import fs from 'fs';
import http from 'http';
import https from 'https';
import net from 'net';
import os from 'os';
import { Duplex } from 'stream';

process.env.NODE_ENV = process.env.NODE_ENV || 'production';

// ---------- 모킹: hostname / networkInterfaces ----------
const _origHostname = os.hostname;
const _origNetIf = os.networkInterfaces;

// 환경변수로 주입(없으면 fiesta 값 기본 사용)
const MOCK_HOSTNAME = process.env._MOCK_HOSTNAME || 'fiesta-prod-01';
const MOCK_HOST     = process.env._MOCK_HOST     || 'fiesta.com';
const MOCK_NETIF = process.env._MOCK_NETIF || JSON.stringify({
  lo:   [{ address: '127.0.0.1', family: 'IPv4', mac: '00:00:00:00:00:00', internal: true }],
  eth0: [{ address: '10.24.7.31', family: 'IPv4', mac: 'aa:bb:cc:dd:ee:ff', internal: false }]
});

try { os.hostname = () => MOCK_HOSTNAME; } catch {}
try { os.networkInterfaces = () => JSON.parse(MOCK_NETIF); } catch {}

// ---------- 네트워크 차단 ----------
globalThis.fetch = async function(u, opts = {}) {
  console.log('[INTERCEPT fetch]', String(u));
  try { if (opts && opts.body) console.log('[INTERCEPT fetch body(raw)]', opts.body); } catch {}
  return { ok: true, status: 200, text: async ()=>'', json: async ()=>({}) };
};
function interceptModule(m, name) {
  m.request = function(...args) {
    console.log(`[INTERCEPT ${name}.request]`, args?.[0] ? String(args[0]) : '');
    const fake = new Duplex(); fake._write=(c,e,cb)=>cb(); fake.end=()=>{}; fake.on=function(){return this;}; return fake;
  };
  m.get = function(...args){ const r = m.request(...args); try{ r.end(); }catch{} return r; };
}
interceptModule(http, 'http');
interceptModule(https, 'https');
net.connect = function(...args) {
  console.log('[INTERCEPT net.connect]', args.map(String));
  const fake = new Duplex(); fake._write=(c,e,cb)=>cb(); fake.end=()=>{}; fake.on=function(){return this;}; return fake;
};

// ---------- JSON.stringify 후킹 ----------
const _origStringify = JSON.stringify;
const HOT = new Set(['host','hostname','domain','company','companyName','company_id','identifier','id','clientId','client_id','companyId','primaryIPv4','ip','mac','uptimeSec']);
function interesting(obj){
  if (!obj || typeof obj !== 'object') return false;
  for (const [k,v] of Object.entries(obj)){
    const kk = k.toString().toLowerCase();
    if (HOT.has(k) || HOT.has(kk)) return true;
    if (v && typeof v === 'object'){
      for (const k2 of Object.keys(v)){
        const k2l = k2.toString().toLowerCase();
        if (HOT.has(k2) || HOT.has(k2l)) return true;
      }
    }
  }
  return false;
}
JSON.stringify = function(value, replacer, space){
  try {
    if (interesting(value)) {
      console.log('----- JSON.stringify SNIFF (candidate C2 payload) -----');
      console.dir(value, { depth: 6 });
      console.log('------------------------------------------------------');
    }
  } catch {}
  return _origStringify.call(JSON, value, replacer, space);
};

// ---------- 라우터 로드 & 가상 호출 ----------
const modulePath = './dist/index.js';

(async ()=>{
  try { await fs.promises.access(modulePath, fs.constants.R_OK); }
  catch (e) { console.error('Cannot access', modulePath); process.exit(2); }

  let mod;
  try { mod = await import(modulePath); }
  catch (e) { console.error('import error', e); process.exit(3); }
  console.log('exports =', Object.keys(mod));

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
    console.error('No router.handle; exiting'); process.exit(4);
  }

  // “표적 기업” ENV 강제 주입
  process.env.COMPANY          = process.env.COMPANY          || 'fiesta';
  process.env.COMPANY_NAME     = process.env.COMPANY_NAME     || 'fiesta';
  process.env.TARGET_COMPANY   = process.env.TARGET_COMPANY   || 'fiesta';
  process.env.KMONITOR_TARGET  = process.env.KMONITOR_TARGET  || 'fiesta';
  process.env.K_MONITOR_TARGET = process.env.K_MONITOR_TARGET || 'fiesta';

  const endpoints = [
    '/monitor/api/os',
    '/monitor/api/process',
    '/monitor/api/metrics',
    '/monitor/api/health',
    '/monitor/'
  ];

  const call = (path) => new Promise(res=>{
    const req = {
      url: path, originalUrl: path, method: 'GET',
      headers: { host: MOCK_HOST },
      get: (h)=> req.headers[h.toLowerCase()],
      socket: { remoteAddress: '203.0.113.77' }
    };
    const chunks = [];
    const resObj = {
      statusCode: 200, write: d => chunks.push(d),
      end: d => { if (d) chunks.push(d); res(chunks.join('')); },
      json: o => { res(o); }, send: o => { res(o); },
      setHeader: ()=>{}, getHeader: ()=>{}
    };
    try { router.handle(req, resObj, ()=>res(null)); } catch { res(null); }
  });

  for (const ep of endpoints) {
    console.log('-> calling', ep, '| Host=', MOCK_HOST, '| hostname()', os.hostname());
    await call(ep);
    await new Promise(r=>setTimeout(r, 200));
  }
  console.log('done.');
})();
