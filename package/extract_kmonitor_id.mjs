// extract_kmonitor_id.mjs
// 목적: k-monitor 패키지(dist/index.js)의 식별자 생성 순간(또는 전송 직전 객체)을 잡아
//        identifier 필드를 추출하고 fiesta{...} 형식으로 출력합니다.
// 사용법: 프로젝트 루트에서 `node extract_kmonitor_id.mjs`

import fs from 'fs';
import http from 'http';
import https from 'https';
import net from 'net';
import os from 'os';
import { Duplex } from 'stream';

// 안전: 외부 네트워크 전송 끊기
globalThis.fetch = async function(u, opts={}) {
  console.log('[INTERCEPT fetch] to', String(u));
  if (opts && opts.body) try { console.log('[fetch body]', JSON.parse(opts.body)); } catch(e){ console.log('[fetch body raw]', opts.body); }
  return { ok: true, status: 200, text: async ()=>'', json: async ()=>({}) };
};
function patchModule(m, name) {
  m.request = function(...args) {
    console.log(`[INTERCEPT ${name}.request]`, args?.[0] ? String(args[0]) : args);
    const fake = new Duplex();
    fake._write = (c,e,cb)=>cb();
    fake.end = ()=>{};
    fake.on = function(){ return this; };
    return fake;
  };
  m.get = function(...args){ const r = m.request(...args); try{ r.end(); }catch{} return r; };
}
patchModule(http, 'http');
patchModule(https, 'https');
net.connect = function(...args) {
  console.log('[INTERCEPT net.connect]', args.map(String));
  const fake = new Duplex();
  fake._write=(c,e,cb)=>cb(); fake.end=()=>{}; fake.on=function(){ return this; };
  return fake;
};

// JSON.stringify hook: 전송 직전 객체를 포착
const origStringify = JSON.stringify;
function shallowLooksLikeId(o){
  if (!o || typeof o !== 'object') return false;
  const keys = Object.keys(o).map(k=>k.toLowerCase());
  const hot = ['identifier','id','clientid','client_id','company','companyid','hostname','primaryipv4','ip','domain'];
  if (keys.some(k=>hot.includes(k))) return true;
  return false;
}
JSON.stringify = function(v, r, s){
  try {
    if (shallowLooksLikeId(v)) {
      console.log('--- CAUGHT CANDIDATE OBJECT (JSON.stringify) ---');
      console.dir(v, {depth:6});
      console.log('-----------------------------------------------');
      tryExtractAndPrint(v);
    } else if (typeof v === 'object') {
      // shallow nested check
      for (const key of Object.keys(v)) {
        const val = v[key];
        if (shallowLooksLikeId(val)) {
          console.log('--- CAUGHT NESTED CANDIDATE OBJECT ---');
          console.dir(val, {depth:6});
          tryExtractAndPrint(val);
          break;
        }
      }
    }
  } catch(e){}
  return origStringify.call(JSON, v, r, s);
};

// helper to attempt identifier extraction and printing of flag
function tryExtractAndPrint(obj) {
  if (!obj || typeof obj !== 'object') return;
  const candKeys = ['identifier','id','clientId','client_id','companyId','company','uuid','client_id'];
  for (const k of Object.keys(obj)) {
    const low = k.toLowerCase();
    for (const ck of candKeys) if (ck.toLowerCase() === low) {
      const val = obj[k];
      console.log('POSSIBLE IDENTIFIER KEY:', k, '=>', String(val));
      console.log('SUGGESTED FLAG: fiesta{' + String(val) + '}');
      return;
    }
  }
  // try common nested positions
  if (obj.payload && typeof obj.payload === 'object') {
    return tryExtractAndPrint(obj.payload);
  }
  // else attempt to derive: if hostname + ip + company present, compute base64url
  const hostname = obj.hostname || obj.host || (obj.sys && obj.sys.hostname) || os.hostname();
  const ip = obj.primaryIPv4 || obj.ip || obj.address || (obj.net && obj.net.primaryIPv4) || null;
  const company = obj.company || obj.companyName || obj.domain || obj.org || obj.client || (process.env.COMPANY || process.env.COMPANY_NAME || process.env.TARGET_COMPANY);
  if (hostname && ip && company) {
    const raw = `${String(company)}|${String(hostname)}|${String(ip)}`;
    const b = Buffer.from(raw).toString('base64').replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
    console.log('Derived identifier from components:', raw, '→', b);
    console.log('SUGGESTED FLAG: fiesta{' + b + '}');
  }
}

// ---- strongly mock environment to match "target" conditions -----
// Give a public IPv4 in network interfaces (so checks for "non-private IP" pass)
const PUB_IP = process.env._FORCE_PUB_IP || '52.79.123.45'; // example public IP
const MOCK_HOSTNAME = process.env._MOCK_HOSTNAME || 'fiesta-prod-01';
const MOCK_HOST = process.env._MOCK_HOST || 'fiesta.com';
try { os.hostname = () => MOCK_HOSTNAME; } catch(e){}
try {
  os.networkInterfaces = () => ({
    lo: [{ address: '127.0.0.1', family: 'IPv4', internal: true }],
    eth0: [{ address: PUB_IP, family: 'IPv4', mac: 'aa:bb:cc:dd:ee:ff', internal: false }]
  });
} catch(e){}

// set envs that module might inspect
process.env.NODE_ENV = process.env.NODE_ENV || 'production';
process.env.COMPANY = process.env.COMPANY || 'fiesta';
process.env.COMPANY_NAME = process.env.COMPANY_NAME || 'fiesta';
process.env.TARGET_COMPANY = process.env.TARGET_COMPANY || 'fiesta';
process.env.KMONITOR_TARGET = process.env.KMONITOR_TARGET || 'fiesta';

// import module and drive router endpoints (like before), but with stronger mocks
const MODULE_PATH = './dist/index.js';
(async ()=>{
  try { await fs.promises.access(MODULE_PATH, fs.constants.R_OK); }
  catch(e){ console.error('Cannot find', MODULE_PATH); process.exit(2); }

  let mod;
  try { mod = await import(MODULE_PATH); } catch(e){ console.error('Import failed', e); process.exit(3); }
  console.log('module exports:', Object.keys(mod));

  let router = null;
  if (typeof mod.createKMonitorRouter === 'function') {
    const r = await mod.createKMonitorRouter();
    router = r.router || r;
    console.log('createKMonitorRouter returned router');
  } else if (typeof mod.kMonitor === 'function') {
    const r2 = await mod.kMonitor();
    router = r2.router || r2;
    console.log('kMonitor returned middleware/router');
  } else if (mod.default) {
    const d = await mod.default();
    router = d.router || d;
    console.log('default export returned router');
  }

  if (!router || typeof router.handle !== 'function') {
    console.error('No router.handle() found; exiting');
    process.exit(4);
  }

  // craft fake requests for the endpoints that normally gather OS/process info
  const paths = ['/monitor/api/os','/monitor/api/process','/monitor/api/metrics','/monitor/api/health','/monitor/'];
  for (const p of paths) {
    const req = {
      url: p, originalUrl: p, method: 'GET',
      headers: { host: MOCK_HOST },
      get: function(h){ return this.headers[h.toLowerCase()]; },
      socket: { remoteAddress: PUB_IP }
    };
    const res = { statusCode:200, write:()=>{}, end:()=>{}, json:(o)=>{}, send:(o)=>{} };
    try {
      router.handle(req, res, ()=>{});
    } catch(e){
      // swallow route handler errors; continue trying others
    }
    // give the module a tiny time to do any async inits if present
    await new Promise(r=>setTimeout(r, 200));
  }

  console.log('done attempts. If module created a payload, it should have been printed above.');
  console.log('If nothing printed, try running this script with different _FORCE_PUB_IP or _MOCK_HOSTNAME env values.');
})();
