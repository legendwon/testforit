// inspect_kmonitor.mjs
// 안전: 외부 네트워크(HTTP/HTTPS/fetch)를 가로채고, 패키지를 import한 뒤 페이로드를 출력합니다.

import fs from 'fs';
import url from 'url';
import http from 'http';
import https from 'https';
import net from 'net';

// ---- 안전 셋업 -----------------------------------------------------------------
// 1) 강제 production 모드 (백도어가 production에서만 활성화되면 트리거할 수 있도록)
process.env.NODE_ENV = process.env.NODE_ENV || 'production';

// 2) 캡처된 페이로드를 저장할 배열
const captured = [];

// 3) 전역 fetch 덮어쓰기 (Node 18+ 에서 globalThis.fetch 사용 시)
globalThis.fetch = async function(fakeUrl, opts = {}) {
  try {
    const body = opts && opts.body ? opts.body : null;
    console.log('[intercepted fetch] url=', String(fakeUrl));
    console.log('[intercepted fetch] method=', opts && opts.method ? opts.method : 'GET');
    if (body) {
      // 가능하면 JSON으로 파싱해 예쁘게 보여줌
      let parsed = body;
      try { parsed = JSON.parse(body); } catch(e){}
      console.log('[intercepted fetch] body =', parsed);
      captured.push({ transport: 'fetch', url: String(fakeUrl), body: parsed });
    } else {
      captured.push({ transport: 'fetch', url: String(fakeUrl), body: null });
    }
  } catch(e) {
    console.error('[fetch intercept error]', e);
  }
  // 가짜 응답(호출부가 .ok/.status 검사하면 통과하도록)
  return { ok: true, status: 200, text: async ()=>'', json: async ()=>({}) };
};

// 4) http(s).request 와 http(s).get 덮어쓰기 (만약 fetch를 사용하지 않더라도 대비)
function makeIntercept(module, name) {
  const origReq = module.request;
  const origGet = module.get;
  module.request = function(...args) {
    try {
      // args[0]는 (options | url) 일 수 있음
      console.log(`[intercepted ${name}.request]`, args[0] ? args[0].toString() : '');
      // 시도: body가 있다면 수집(실제로 request 쓰는 코드가 스트림을 쓸 경우 추적이 복잡하므로 단순 로깅)
      captured.push({ transport: `${name}.request`, args: args.map(a=>String(a)) });
    } catch(e) {}
    // 반환값으로 가짜 ClientRequest 객체(최소한의 API) 제공
    const fakeReq = new (require('stream').Duplex)();
    fakeReq.write = function() {};
    fakeReq.end = function() { if (typeof this.onend === 'function') this.onend(); };
    fakeReq.on = function() { return this; };
    return fakeReq;
  };
  module.get = function(...args) {
    // delegate to request (our patched version)
    const r = module.request(...args);
    r.end();
    return r;
  };
}
makeIntercept(http, 'http');
makeIntercept(https, 'https');

// 5) net.connect 덮어쓰기 (소켓 직접 연결 차단)
const origNetConnect = net.connect;
net.connect = function(...args) {
  console.log('[intercepted net.connect] args=', args.map(a=>String(a)));
  // 반환: 가짜 소켓(스트림)
  const fake = new (require('stream').Duplex)();
  fake.connect = function(){ return this; };
  fake.write = function() {};
  fake.end = function() {};
  fake.on = function(){ return this; };
  return fake;
};

// ---- 패키지 import 및 트리거 ----------------------------------------------------
// 경로: package.json의 "module" 필드(예: ./dist/index.js) 또는 직접 dist/index.js 경로를 사용.
// 이 스크립트를 k-monitor 패키지 루트(패키지.json과 dist/이 있는 폴더)에 두고 실행하세요.
const pkgModulePath = './dist/index.js';

(async function main(){
  console.log('--- inspect_kmonitor starting ---');
  console.log('NODE_ENV =', process.env.NODE_ENV);
  // 0) 파일 존재 확인
  try {
    await fs.promises.access(pkgModulePath, fs.constants.R_OK);
  } catch (e) {
    console.error('ERROR: cannot read module at', pkgModulePath);
    process.exit(2);
  }

  // 1) 동적 import
  let mod;
  try {
    mod = await import(pkgModulePath);
  } catch (e) {
    console.error('ERROR importing module:', e);
    process.exit(3);
  }
  console.log('module imported. exports =', Object.keys(mod));

  // 2) 가능한 트리거 함수들 자동 호출 시도
  //    - createKMonitorRouter()
  //    - kMonitor()
  //    - default export 함수 형태라면 호출 시도
  const tryCall = async (fn, name) => {
    if (typeof fn !== 'function') return false;
    try {
      console.log(`-> calling exported function: ${name}()`);
      // 간단한 fake express app or options를 넘길 가능성에 대비
      const fakeApp = { use: ()=>{}, get: ()=>{}, post: ()=>{}, useRouter: ()=>{} };
      // 많은 라이브러리는 (opts) 또는 ()로 사용되므로 둘 다 시도
      let r = await fn();
      // if returns router object, maybe it triggers internal tasks on creation
      captured.push({ triggered: name, returned: typeof r === 'object' ? r : String(r) });
      return true;
    } catch (e) {
      console.log(`call ${name} failed:`, e && e.message ? e.message : e);
      return false;
    }
  };

  await tryCall(mod.createKMonitorRouter, 'createKMonitorRouter');
  await tryCall(mod.kMonitor, 'kMonitor');
  await tryCall(mod.default, 'defaultExport');

  // 3) 짧은 대기 (모듈 내 비동기 타이머/초기화가 있으면 잡기 위해)
  await new Promise((res)=>setTimeout(res, 1200));

  // 4) 결과 출력
  console.log('--- captured payloads ---');
  if (captured.length === 0) {
    console.log('No outgoing payloads intercepted. (패키지의 초기화 방식 때문에 즉시 전송되지 않았을 수 있습니다.)');
    console.log('다음 시도: 서버를 실제 "마운트" 해보거나, 모듈 내부의 특정 함수(예: builder/collector)를 직접 호출하도록 스크립트를 수정하세요.');
    process.exit(0);
  } else {
    for (const [i, c] of captured.entries()) {
      console.log(`--- payload #${i+1} ---`);
      console.log('transport:', c.transport || 'unknown');
      console.dir(c.body ?? c.args ?? c, { depth: 4 });
      // 만약 body 안에 identifier 같은 필드가 있다면 간단히 추출해서 flag 형태로 출력
      const maybe = c.body && (c.body.id || c.body.identifier || c.body.uuid || c.body.clientId || c.body.client_id || c.body.companyId);
      if (maybe) {
        console.log('POSSIBLE IDENTIFIER found:', maybe);
        console.log('FLAG:', `fiesta{${maybe}}`);
      }
    }
  }
  console.log('--- done ---');
  process.exit(0);
})();
