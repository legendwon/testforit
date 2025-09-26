// run_kmonitor_bruteforce.mjs
import { spawnSync } from 'child_process';

// 후보값 목록 — 여기서 더 추가/수정 가능
const hostCandidates = [
  'corp.samsung.com',
  'intranet.samsung.com',
  'samsung.co.kr',
  'corp.lg.com',
  'intranet.lg.com',
  'example.corp.local',
  'example.local',
  'target-company.local'
];

const envVarNames = [
  'COMPANY','COMPANY_NAME','COMPANY_DOMAIN','TARGET_COMPANY',
  'KMONITOR_TARGET','K_MONITOR_TARGET','MONITOR_TARGET','TARGET_DOMAIN',
  'CUSTOMER','ORG','VENDOR'
];

const companyValues = [
  'samsung','samsung.com','lg','lg.com','lotte','examplecorp','targetco'
];

// small helper to run one attempt (synchronously so output is grouped)
function runAttempt(envOverrides) {
  const env = Object.assign({}, process.env, envOverrides);
  console.log('=== Attempt with env:', JSON.stringify(envOverrides));
  const r = spawnSync(process.execPath, ['trigger_once.mjs'], { stdio: 'inherit', env, cwd: process.cwd() });
  if (r.error) console.error('spawn error', r.error);
  console.log('=== done attempt ===\n\n');
}

// iterate combinations (limited to reasonable number)
for (const host of hostCandidates) {
  // try host header only
  runAttempt({ _MOCK_HOST: host });
  // try with various env var names set to likely company values
  for (const name of envVarNames) {
    for (const val of companyValues) {
      const envobj = { _MOCK_HOST: host };
      envobj[name] = val;
      // also provide hostname and a fake network interface for some attempts
      envobj._MOCK_HOSTNAME = `${val}-host`;
      envobj._MOCK_NETIF = JSON.stringify({
        lo: [{ address: '127.0.0.1', family: 'IPv4', mac: '00:00:00:00:00:00', internal: true }],
        eth0: [{ address: '10.0.0.5', family: 'IPv4', mac: 'aa:bb:cc:dd:ee:ff', internal: false }]
      });
      runAttempt(envobj);
    }
  }
}
console.log('All attempts finished. Check above outputs for intercepted payloads.');
