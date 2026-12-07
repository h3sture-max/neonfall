# NEONFALL — 온라인 경쟁 블록 퍼즐

HTML5 Canvas + 순수 JavaScript(ES Modules) 클라이언트와 Node.js(Express + Socket.IO) 서버로 만든
실시간 대전 블록 퍼즐 게임입니다. 로고·그래픽·UI는 모두 이 프로젝트를 위해 새로 만든 독자 디자인입니다.

- 싱글 플레이: **40 LINES(스프린트)**, **BLITZ(2분)**, **SURVIVAL**, **CUSTOM**
- 멀티 플레이: **1v1**, **최대 10인 FFA(개인전)**, **팀 대전(최대 4팀)**, 친구 초대, 공개/비공개·비밀번호 방, 관전, 재대결(선승제)
- **랭크 매칭**: 실력 기반 대기열 → 매칭 수락 → 선승 2, **Glicko-2** 레이팅, 시즌, 리더보드
- 계정: 회원가입/로그인/로그아웃, 닉네임, 프로필 이미지, 비밀번호 변경, 친구·요청·차단
- 통계: APM, PPS, KPP, 승률, 평균 생존 시간, 최대 콤보, 총 공격/방어, 플레이 시간, T-Spin, Perfect Clear, 40L 최고 기록 + 그래프
- **입력 기반 리플레이**: 재생/일시정지/배속/±5초/처음부터/시점 전환
- 키 변경, DAS/ARR/SDF, 음량·효과 설정(브라우저에 저장)

## 🌐 웹사이트

| 버전 | 주소 | 기능 |
|---|---|---|
| **싱글 플레이 (GitHub Pages)** | https://h3sture-max.github.io/neonfall/ | 서버 없이 브라우저만으로 40 LINES · BLITZ · SURVIVAL · CUSTOM, 리플레이, 설정. 기록은 이 브라우저에만 저장 |
| **온라인 전체 버전 (Render)** | 아래 버튼으로 직접 배포 | 대전 · 랭크 · 로그인 · 친구 · 리더보드 · 서버 기록 검증까지 전부 |

[![Deploy to Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/h3sture-max/neonfall)

버튼을 누르면 Render가 저장소의 `render.yaml`(설계도 파일)을 읽어 **게임 서버 + PostgreSQL DB**를 한 번에 만들고,
`JWT_SECRET` 같은 비밀값도 자동으로 무작위 생성합니다. 이삿짐센터에 "가구 배치도"를 건네면 알아서 배치해 주는 것과 같습니다.
배포가 끝나면 `https://neonfall-xxxx.onrender.com` 같은 주소가 생깁니다.
무료 플랜은 한동안 접속이 없으면 서버가 잠들어 첫 접속이 수십 초 걸릴 수 있고, 무료 DB에는 기간·용량 제한이 있을 수 있으니 Render 요금 안내를 확인하세요.

온라인 버전 주소가 생기면 GitHub 저장소 **Settings → Secrets and variables → Actions → Variables** 에 `ONLINE_URL` 을 그 주소로 추가하세요.
다음 배포부터 싱글 플레이 사이트의 잠긴 메뉴에 "온라인 버전 열기" 링크가 나타납니다.

### 📲 앱으로 설치하기 (크롬북 · Windows · Mac · Android)
두 버전 모두 **PWA**(웹사이트를 앱처럼 설치하는 표준)를 지원합니다. 설치하면 브라우저 탭 없이 독립된 창으로 열리고, 앱 목록에 아이콘이 생깁니다.

1. Chrome으로 사이트에 접속합니다.
2. 화면 위쪽의 **⬇ 앱 설치** 버튼을 누릅니다. 버튼이 없으면 주소창 오른쪽의 **설치 아이콘(모니터+화살표)** 이나, Chrome 메뉴 **⋮ → 앱 설치 / 전송, 저장, 공유 → 페이지를 앱으로 설치** 를 누릅니다.
3. 크롬북에서는 런처(왼쪽 아래 동그라미)에 **NEONFALL** 이 생기고, 선반에 고정할 수 있습니다.

한 번 열어 둔 뒤에는 **인터넷이 끊겨도 싱글 플레이**가 됩니다. 온라인 대전은 당연히 인터넷이 필요합니다.
새 버전이 배포되면 앱을 다시 열 때 자동으로 최신 파일을 받습니다.

---

## 1. 빠른 시작 (로컬 개발)

### 준비물
| 항목 | 버전 | 비고 |
|---|---|---|
| Node.js | 20 이상 (22 권장) | `node -v` 로 확인 |
| PostgreSQL | 14 이상 | 직접 설치하거나 Docker로 실행 |

PostgreSQL이 없다면 Docker 한 줄로 띄울 수 있습니다.

```bash
docker run -d --name neonfall-db -e POSTGRES_USER=neonfall -e POSTGRES_PASSWORD=neonfall -e POSTGRES_DB=neonfall -p 5432:5432 postgres:16-alpine
```

### 설치와 실행

```bash
npm install
```

```bash
cp .env.example .env
```

`.env` 를 열어 `DATABASE_URL` 과 `JWT_SECRET` 을 채웁니다. 위 Docker 명령을 썼다면 다음과 같습니다.

```
DATABASE_URL="postgresql://neonfall:neonfall@localhost:5432/neonfall?schema=public"
JWT_SECRET="(아래 명령으로 만든 긴 무작위 문자열)"
```

```bash
node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
```

```bash
npx prisma migrate dev
```

```bash
npm run dev
```

브라우저에서 **http://localhost:3000** 을 엽니다. 멀티플레이를 혼자 시험하려면 일반 창과 시크릿 창(또는 다른 브라우저)을 함께 열면 됩니다.
로그인하지 않아도 **게스트**로 방 대전을 할 수 있고, 랭크·기록 저장·친구 기능은 회원가입이 필요합니다.

### npm 스크립트
| 명령 | 하는 일 |
|---|---|
| `npm run dev` | 개발 서버 (서버/엔진 코드가 바뀌면 자동 재시작) |
| `npm start` | 운영 모드 실행 |
| `npm test` | Vitest 단위·통합 테스트 99개 (PostgreSQL 필요) |
| `npm run test:e2e` | 실제 브라우저로 랭크/FFA/팀/관전/친구/초대 시나리오 검증 (Playwright 필요) |
| `npm run db:migrate` | 개발용 마이그레이션 (`prisma migrate dev`) |
| `npm run db:deploy` | 운영용 마이그레이션 적용 (`prisma migrate deploy`) |
| `npm run build:static` | 서버 없는 싱글 플레이 사이트를 `dist/` 에 생성 (GitHub Pages용, `master` push 시 자동 배포) |

E2E 테스트는 Playwright와 Chromium이 있어야 합니다.

```bash
npm i -D playwright && npx playwright install chromium
```

---

## 2. 기본 조작 (설정에서 변경 가능)

| 동작 | 키 |
|---|---|
| 좌/우 이동 | ← / → |
| 소프트 드롭 | ↓ |
| 하드 드롭 | Space |
| 시계 방향 회전 | X, ↑ |
| 반시계 회전 | Z |
| 180° 회전 | A |
| 홀드 | C |
| 일시정지(싱글) / 기권 메뉴(온라인) | Esc |
| 즉시 재시작(싱글) | R |

**DAS / ARR / SDF** 는 설정 화면에서 조절합니다.
- **DAS**(Delayed Auto Shift): 방향키를 누른 채로 있을 때 "연속 이동이 시작되기까지 기다리는 시간"입니다. 키보드에서 글자 키를 꾹 누르면 잠깐 멈췄다가 `aaaa…` 로 연속 입력되는 것과 같은 원리입니다.
- **ARR**(Auto Repeat Rate): 연속 이동이 시작된 뒤 "한 칸씩 움직이는 간격"입니다. 0이면 순간이동처럼 벽까지 붙습니다.
- **SDF**(Soft Drop Factor): 소프트 드롭이 기본 낙하보다 몇 배 빠른지입니다.

---

## 3. 게임 규칙 요약

- 보드 10×20 + 화면 위에 숨겨진 버퍼 20줄, **7-bag**(7종 블록을 한 주머니에 넣고 섞어서 하나씩 꺼내는 방식이라, 같은 블록이 너무 오래 안 나오는 일이 없습니다)
- **SRS 회전 + 180° 회전**: 회전하다 벽이나 블록에 막히면 정해진 순서대로 "살짝 옆으로 밀어 보는" 후보 위치(킥)를 시도합니다. 좁은 주차 공간에서 핸들을 꺾었다가 조금씩 앞뒤로 움직여 넣는 것과 비슷합니다.
- **락 딜레이**: 블록이 바닥에 닿아도 0.5초 동안은 움직일 수 있고, 움직이면 다시 세어 줍니다(최대 15회).
- **공격(쓰레기 줄)**: 한 번에 여러 줄 삭제, **T-Spin / Mini**, **B2B**(어려운 삭제를 연속으로 하면 보너스), **콤보**, **Perfect Clear**(+10) 로 상대에게 줄을 보냅니다.
- **상쇄(Cancel)**: 받을 쓰레기 줄이 대기 중일 때 내가 공격하면 먼저 그 줄을 지웁니다. 날아오는 공을 내 공으로 맞혀 떨어뜨리는 것과 같습니다.
- 들어온 공격은 약 0.33초 대기 후, **줄을 지우지 않은 블록을 놓을 때** 한 번에 최대 8줄까지 올라옵니다(방 설정에서 변경).
- 다인전 공격 대상: 균등/무작위/KO 노리기/나를 공격 중인 사람/직접 지정(상대 보드 클릭). 팀전에서는 같은 팀을 절대 공격하지 않습니다.

---

## 4. 구조

```
index.html                 모든 화면의 마크업 (해시 라우터로 전환)
client/css/                main / menu / game / profile / animation
client/js/
  engine/                  게임 규칙 (브라우저·서버가 똑같은 코드를 공유)
    board, pieces, rng, collision, srs, rotation, movement, gravity,
    lockDelay, hold, scoring, garbage, gameState(Game, simulate)
  core/                    입력(InputController), 고정 프레임 루프(GameSession)
  renderer/                Canvas 렌더러, 이펙트, 파티클
  modes/                   sprint / blitz / survival / custom / versus 규칙
  multiplayer/             socket(연결), synchronization(대전 동기화), room(방), matchmaking
  ui/                      화면별 UI, 리플레이 뷰어, 프로필 그래프, 리더보드
  utils/                   설정 저장, 효과음/BGM(WebAudio), 랭크 티어
  net/api.js               REST 호출
server/
  server.js                Express + Socket.IO 부팅, 보안 헤더, CSRF, 레이트 리밋
  sockets.js               소켓 이벤트 라우팅 (방, 게임 입력, 매칭)
  gameServer.js            한 판(Match)의 진행: 카운트다운, 공격 라우팅, KO, 결과
  gameLogic.js             플레이어별 서버 시뮬레이션(PlayerSim), 타깃 선택
  antiCheat.js             입력 검증, 키 입력 속도 감시, 레이트 리미터
  roomManager.js           방 생성/참가/비밀번호/방장 권한/팀/관전/선승제
  matchmaking.js           실력 기반 대기열과 매칭 수락
  ranking.js               Glicko-2
  authentication.js        회원가입/로그인/세션(JWT 쿠키)/비밀번호 변경
  api.js                   프로필, 통계, 리더보드, 친구, 아바타, 리플레이, 솔로 기록
  replayManager.js         솔로 기록 검증(서버 재시뮬레이션), 리플레이 저장/조회
  database.js              Prisma, 시즌, 경기 결과 저장, 통계 누적
  presence.js              접속 상태, 차단 목록
prisma/schema.prisma       User, Profile, Season, Rank, Match, MatchPlayer, SoloRecord, Replay, Friend, GameStatistics
tests/                     engine, rotation, scoring, garbage, multiplayer, ranking, matchmaking, api + e2e/
deploy/                    nginx 설정(HTTPS/WSS), systemd 서비스
Dockerfile, docker-compose.yml
```

---

## 5. 핵심 설계 (비유로 이해하기)

### 결정론적 엔진 — "같은 악보는 언제나 같은 연주"
게임은 초당 60프레임 단위로 진행되고, 블록 순서는 **시드(seed)** 로 정해지는 난수로 만듭니다.
그래서 "시드 + 몇 번째 프레임에 어떤 키를 눌렀다/뗐다"라는 기록만 있으면 언제 어디서 다시 돌려도 **똑같은 결과**가 나옵니다.
악보(입력 기록)만 있으면 어떤 피아노(브라우저·서버)로 쳐도 같은 곡이 나오는 것과 같습니다.
이 성질 덕분에 리플레이는 영상이 아니라 아주 작은 입력 기록으로 저장되고, 서버는 그 기록을 직접 다시 돌려서 검증할 수 있습니다.

### 서버 권위(Server-authoritative) — "심판이 직접 기록을 다시 재 보는 경기"
클라이언트는 약 0.1초마다 "이 프레임까지 이런 입력을 했고, 내 보드 상태의 지문(해시)은 이것"이라고 서버에 보냅니다.
서버는 같은 엔진으로 그 입력을 **직접 다시 시뮬레이션**하고 지문을 비교합니다.
- 공격량·KO·순위는 **서버가 계산한 값만** 인정합니다. 클라이언트가 "나 10줄 보냈어"라고 주장해도 소용없습니다.
- 지문이 다르면 서버가 정답 기록을 보내 클라이언트를 바로잡습니다(**resync**).
- 미래 프레임 입력, 비정상적으로 빠른 키 입력(초당 40회 초과), 중복·순서가 뒤바뀐 묶음(seq 번호)은 거부합니다.

### 클라이언트 예측 — "내 화면은 먼저 움직이고, 정답은 나중에 맞춰 본다"
키를 누를 때마다 서버 응답을 기다리면 반응이 느려집니다. 그래서 내 보드는 내 브라우저에서 즉시 움직이고(예측),
서버는 뒤에서 같은 입력을 검증합니다. 대부분은 둘이 일치하고, 어긋날 때만 위의 resync가 일어납니다.
받는 공격은 서버가 "몇 줄, 몇 번째 칸에 구멍"까지 정해서 보내고, 클라이언트가 그 공격을 정해진 시간 안에 반영하지 않으면 서버가 강제로 반영합니다.

### 재접속
연결이 끊겨도 30초 안에 돌아오면 서버가 지금까지의 입력 기록을 보내 주고, 그걸로 보드를 복원해서 이어서 플레이합니다.
연결은 되어 있지만 20초 넘게 입력을 보내지 않으면 기권 처리됩니다.

### Glicko-2 — "실력 점수 + 그 점수를 얼마나 믿을 수 있는지"
Elo가 "점수" 하나만 쓴다면, Glicko-2는 **레이팅**과 함께 **RD(불확실성)** 를 기록합니다.
새 계정은 RD가 커서 한 판에 점수가 크게 움직이고, 경기를 많이 할수록 RD가 줄어 점수가 안정됩니다.
일기예보의 "내일 20도 ± 5도"에서 ±5도가 RD라고 생각하면 됩니다. 매칭은 비슷한 레이팅끼리 묶되, 오래 기다리면 허용 범위를 넓혀 갑니다.

---

## 6. 보안

| 위협 | 대응 |
|---|---|
| 비밀번호 유출 | **bcrypt** 해시만 저장(운영 cost 12). 원문은 어디에도 저장·로그하지 않음. 존재하지 않는 아이디도 같은 시간이 걸리도록 처리해 계정 존재 여부를 추측하기 어렵게 함 |
| 세션 탈취 | JWT를 **httpOnly + SameSite=Lax + (운영) Secure** 쿠키로 저장 → 페이지 스크립트가 읽을 수 없음. 비밀번호 변경·"모든 기기 로그아웃" 시 기존 토큰 무효화 |
| XSS (악성 스크립트 삽입) | 사용자 텍스트는 모두 `textContent` 로만 화면에 넣음(HTML로 해석되지 않음). **CSP** 로 외부·인라인 스크립트 실행 차단 |
| SQL Injection | Prisma의 매개변수화 쿼리만 사용(문자열로 SQL을 조립하지 않음) |
| CSRF (다른 사이트가 내 쿠키로 요청 위조) | 상태 변경 API는 `X-Requested-With` 헤더 + Origin 검사 필수, WebSocket 핸드셰이크도 Origin 검사 |
| 요청 폭주 | API 분당 300회, 로그인/가입 15분 20회, 소켓 이벤트별 토큰 버킷, 채팅 속도 제한 |
| 업로드 | 아바타는 PNG/JPEG/WEBP **파일 시그니처(매직 바이트)** 검사, 200KB 제한 |
| 기록 조작 | 솔로 기록은 서버가 발급한 1회용 시드 + 입력 기록을 서버가 재시뮬레이션해서 검증, 실제 경과 시간보다 빠른 기록은 거부 |

---

## 7. 배포

HTTPS/WSS 배포 방법(Docker Compose, VPS + nginx + certbot, Render/Railway)은 **[DEPLOY.md](DEPLOY.md)** 에 정리했습니다.

## 8. 알려진 제한

- 방·게임 상태는 서버 메모리에 있으므로 **서버 1대(단일 인스턴스)** 기준입니다. 여러 대로 늘리려면 Socket.IO Redis 어댑터와 방 상태 공유가 추가로 필요합니다.
- 서버 재시작 시 진행 중인 게임은 사라집니다(완료된 경기·기록·리플레이는 DB에 남습니다).
- Docker 이미지는 작성되어 있지만, 개발 환경에 Docker 데몬이 없어 실제 이미지 빌드는 검증하지 못했습니다. 같은 단계(`npm ci` → `prisma generate` → 개발 의존성 제거 → 운영 모드로 빈 DB에 마이그레이션 후 실행)는 별도 폴더에서 직접 실행해 확인했습니다.
