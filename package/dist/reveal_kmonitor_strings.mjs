// reveal_kmonitor_strings.mjs (path-robust version)
// 실행 위치/파일 위치에 상관없이 k-monitor의 index.js를 찾아서 문자열을 복원해 출력

import fs from 'fs';
import http from 'http';
import https from 'https';
import net from 'net';
import { Duplex } from 'stream';
import { fileURLToPath } from 'url';
import path from 'path';

// ---- 네트워크 차단 (안전) ----
globalThis.fetch = async () => ({ ok: true, status: 200, text: async()=>'', json: async()=>({}) });
http.request = function(){ const s=new Duplex(); s._write=(_,__,cb)=>cb(); s.end=()=>{}; s.on=()=>s; return s; };
https.request = http.request;
net.connect = function(){ const s=new Duplex(); s._write=(_,__,cb)=>cb(); s.end=()=>{}; s.on=()=>s; return s; };

// ---- 경로 해석: 스크립트가 어디 있든 index.js를 찾기 ----
const __filename = fileURLToPath(import.meta.url);
const __dirname  = path.dirname(__filename);

// 후보 경로들: (1) 스크립트와 같은 폴더의 index.js (dist/index.js)
//            (2) 루트 기준 ../dist/index.js
//            (3) 루트 기준 ./dist/index.js
const candidates = [
  path.resolve(__dirname, 'index.js'),
  path.resolve(__dirname, '../dist/index.js'),
  path.resolve(process.cwd(), 'dist/index.js'),
];

let MODULE_PATH = null;
for (const p of candidates) {
  try { await fs.promises.access(p, fs.constants.R_OK); MODULE_PATH = p; break; } catch {}
}
if (!MODULE_PATH) {
  console.error('❌ index.js를 찾지 못했습니다. 확인한 경로들:', candidates);
  process.exit(1);
}
console.log('✅ Using module:', MODULE_PATH);

// ---- 헥스 이스케이프 문자열 디코더 ----
function decodeEscaped(s){
  const hexSeq = s.match(/\\x[0-9a-fA-F]{2}(?:\\x[0-9a-fA-F]{2})*/g);
  if (!hexSeq) return null;
  const bytes = hexSeq.join('').match(/\\x([0-9a-fA-F]{2})/g).map(h=>parseInt(h.slice(2),16));
  const chars = String.fromCharCode(...bytes);
  if (/^(?:0x[0-9a-fA-F]{2})+$/.test(chars)) {
    return chars.match(/0x([0-9a-fA-F]{2})/g).map(t=>String.fromCharCode(parseInt(t.slice(2),16))).join('');
  }
  return chars;
}

// ---- 모듈 로드 & 라우터 핸들러에서 문자열 추출 ----
let mod;
try {
  mod = await import(pathToFileURL(MODULE_PATH).href);
} catch (e) {
  console.error('❌ Error importing module:', e?.message || e);
  process.exit(2);
}
console.log('exports:', Object.keys(mod));

// 라우터 얻기
let router = null;
for (const key of ['createKMonitorRouter','kMonitor','default']) {
  if (!mod[key]) continue;
  try {
    const r = await (typeof mod[key] === 'function' ? mod[key]() : mod[key]);
    if (r && (r.router || r).handle) { router = r.router || r; break; }
  } catch {}
}
if (!router) {
  console.error('❌ Router(.handle) 를 찾을 수 없습니다.');
  process.exit(3);
}
const stack = Array.isArray(router.stack) ? router.stack : [];
console.log('router.stack length =', stack.length);

const seen = new Set();
for (let i=0; i<stack.length; i++){
  const layer = stack[i];
  const fn = layer?.handle;
  if (typeof fn !== 'function') continue;
  const src = fn.toString();

  // 따옴표 안의 \x.. 패턴 수집
  const hits = Array.from(src.matchAll(/['"]((?:\\x[0-9a-fA-F]{2}){2,})['"]/g)).map(m=>m[1]);
  if (!hits.length) continue;

  console.log(`\n--- layer #${i} ---`);
  for (const h of hits) {
    const d = decodeEscaped(h);
    if (d && !seen.has(d)) {
      seen.add(d);
      console.log('DECODED:', JSON.stringify(d));
    }
  }
  console.log('FN_SNIPPET:', src.slice(0,600).replace(/\n/g,'\\n'));
}

if (!seen.size) {
  console.log('\n(참고) 라우터 핸들러에서 난독화 문자열을 찾지 못했습니다. 다른 엔트리에서 조립될 수 있습니다.');
}

// Node <20 호환 위해
function pathToFileURL(p){ const u = new URL('file://'); u.pathname = path.resolve(p).replace(/\\/g,'/'); return u; }
