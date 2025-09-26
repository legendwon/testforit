# k-monitor

Express 애플리케이션에 간단히 부착해 `/monitor` 경로에서 서버의 상태와 하드웨어 사용량을 시각화하는 Node.js 모니터링 라이브러리입니다.

- 대시보드: 메모리/디스크 도넛 차트, Load Average(1m/5m/15m) 라인 차트
- API: 헬스체크, OS 정보, 프로세스 정보, 시스템 메트릭, 디스크 사용량
- 사용 방식: 라우터 부착 또는 미들웨어 한 줄(`app.use(kMonitor())`)

## 설치
```bash
npm i k-monitor
```

## 사용법
### 사용법 1) 라우터로 부착
```js
import express from 'express';
import { createKMonitorRouter } from 'k-monitor';

const app = express();
const { path, router } = createKMonitorRouter(); // 기본 path: '/monitor'
app.use(path, router);

app.listen(3000, () => console.log('Ready on http://localhost:3000/monitor'));
```

### 사용법 2) 미들웨어 한 줄로 부착
```js
import express from 'express';
import { kMonitor } from 'k-monitor';

const app = express();
app.use(kMonitor()); // 내부적으로 '/monitor' 경로에 라우터 마운트

app.listen(3000, () => console.log('Ready on http://localhost:3000/monitor'));
```

## 엔드포인트
- GET `/monitor/`            대시보드(정적)
- GET `/monitor/api/health`  헬스 체크(status, uptimeSec)
- GET `/monitor/api/metrics` 시스템 메트릭(플랫폼, 아키텍처, CPU 수, 메모리, 로드 평균)
- GET `/monitor/api/os`      OS 상세(Hostname, Type/Platform, Release, Arch, Uptime, LoadAvg, Memory, Primary IPv4 등)
- GET `/monitor/api/process` 프로세스/런타임 정보(PID/PPID, Node 버전, Uptime, 사용자/권한, CWD, 시작 시각, 실행 플래그 등)
- GET `/monitor/api/disk`    디스크 사용량(플랫폼 별 best-effort: Linux/macOS `df -kP` 파싱)

## 옵션
```ts
createKMonitorRouter({
  pathPrefix: '/monitor', // 대시보드/API가 마운트될 경로. 기본값 '/monitor'
});

// 동일 옵션을 kMonitor()에도 전달 가능
app.use(kMonitor({ pathPrefix: '/monitor' }));
```

## 보안/배포 가이드
- 기본 인증/토큰 검증은 제공하지 않습니다. 운영 환경에서는 프록시/방화벽/인증 미들웨어 등으로 보호하세요.
- 네트워크 외부로 노출하지 않거나, 읽기 전용 권한의 별도 서브 도메인으로 제공하는 것을 권장합니다.
