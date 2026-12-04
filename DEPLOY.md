# NEONFALL 배포 가이드 (HTTPS / WSS)

실서비스에서는 반드시 **HTTPS**(웹페이지)와 **WSS**(실시간 게임 연결)를 써야 합니다.

- **HTTPS**는 편지를 봉투에 넣어 봉인하는 것과 같습니다. 중간에서 누가 가로채도 내용(비밀번호, 세션 쿠키)을 읽거나 바꿀 수 없습니다.
- **WSS**는 같은 봉인을 WebSocket(서버와 브라우저 사이에 계속 열어 두는 전화선 같은 연결)에 적용한 것입니다. HTTPS 페이지에서는 브라우저가 암호화되지 않은 `ws://` 연결을 막기 때문에, HTTPS를 켜면 WSS도 함께 필요합니다.
- 이 서버는 `NODE_ENV=production` 일 때 쿠키에 `Secure`(HTTPS에서만 전송) 속성을 붙이고 HSTS 헤더를 보냅니다. 그래서 **운영 모드는 HTTPS 뒤에서만 로그인이 정상 동작**합니다.

일반적인 구성은 다음과 같습니다.

```
브라우저 ──HTTPS/WSS──▶ 리버스 프록시(nginx·Caddy·PaaS 라우터) ──HTTP/WS──▶ Node 서버(3000) ──▶ PostgreSQL
```

**리버스 프록시**는 건물 안내 데스크와 같습니다. 바깥 손님(인터넷)과는 암호화된 대화를 하고, 건물 안쪽(내 서버)으로는 요청을 그대로 전달합니다. 인증서 관리를 이곳에서 한 번에 처리합니다.

---

## 0. 운영 환경 변수

| 변수 | 필수 | 설명 |
|---|---|---|
| `DATABASE_URL` | ✅ | `postgresql://USER:PASS@HOST:5432/DB?schema=public` |
| `JWT_SECRET` | ✅ | 32자 이상 무작위 문자열. 비어 있거나 짧거나 예시 값(`change-me…`)이면 운영 모드에서 서버가 시작을 거부합니다 |
| `NODE_ENV` | ✅ | `production` |
| `PORT` |  | 기본 3000 (PaaS는 자동 지정) |
| `TRUST_PROXY` | 프록시 뒤라면 ✅ | `1`: 프록시가 알려 주는 실제 접속자 IP를 믿음. 레이트 리밋이 "프록시 IP 하나"가 아니라 사용자별로 동작하게 됩니다 |
| `ALLOWED_ORIGINS` |  | 다른 도메인에서 API/소켓을 쓸 때만. 쉼표로 구분 (`https://game.example.com`) |

`JWT_SECRET` 은 다음 명령으로 만듭니다.

```bash
node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
```

서버 상태는 `GET /healthz` 로 확인합니다. DB 연결이 정상이면 `{"ok":true,...}`, 아니면 HTTP 503을 돌려줍니다.

---

## A. VPS + Docker Compose + nginx + Let's Encrypt (권장)

Ubuntu 22.04/24.04 서버, 도메인(`game.example.com`)의 A 레코드가 서버 IP를 가리키는 상태를 가정합니다.

**1) 프로그램 설치**

```bash
sudo apt update && sudo apt install -y docker.io docker-compose-v2 nginx certbot python3-certbot-nginx git
```

**2) 코드와 환경 변수**

```bash
git clone <저장소 주소> /opt/neonfall && cd /opt/neonfall
```

```bash
cp .env.example .env
```

`.env` 에 최소한 다음을 넣습니다. `DATABASE_URL` 은 compose 파일이 자동으로 만들어 주므로 비워 둬도 됩니다.

```
JWT_SECRET=...(위에서 만든 값)
POSTGRES_PASSWORD=...(DB 비밀번호, 무작위로)
NODE_ENV=production
TRUST_PROXY=1
```

**3) 앱과 DB 실행** — 컨테이너가 시작될 때 `prisma migrate deploy` 로 테이블을 자동 생성합니다.

```bash
sudo docker compose up -d --build
```

```bash
curl -s http://127.0.0.1:3000/healthz
```

앱 포트는 `127.0.0.1:3000` 에만 열리므로 외부에서는 nginx를 통해서만 접근됩니다.

**4) nginx + 인증서**

```bash
sudo cp deploy/nginx.conf /etc/nginx/sites-available/neonfall
```

파일 안의 `game.example.com` 을 실제 도메인으로 바꿉니다. 인증서를 받기 전에는 443 블록의 `ssl_certificate` 경로가 아직 없으므로, 처음에는 80 블록만 남기고 시작한 뒤 certbot이 443 설정을 채우게 해도 됩니다.

```bash
sudo ln -s /etc/nginx/sites-available/neonfall /etc/nginx/sites-enabled/ && sudo nginx -t && sudo systemctl reload nginx
```

```bash
sudo certbot --nginx -d game.example.com
```

certbot은 90일짜리 인증서를 발급하고 자동 갱신 타이머를 등록합니다.

**WSS가 동작하는 핵심 설정** (`deploy/nginx.conf` 에 포함):

```nginx
location /socket.io/ {
    proxy_pass http://neonfall;
    proxy_http_version 1.1;
    proxy_set_header Upgrade $http_upgrade;       # "이 연결을 WebSocket으로 바꿔 주세요" 요청을 전달
    proxy_set_header Connection $connection_upgrade;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_read_timeout 120s;                      # 오래 열려 있는 연결이 끊기지 않게
}
```

**5) 업데이트**

```bash
cd /opt/neonfall && git pull && sudo docker compose up -d --build
```

**6) 백업** (DB 덤프)

```bash
sudo docker compose exec db pg_dump -U neonfall neonfall > backup-$(date +%F).sql
```

---

## B. VPS에 직접 설치 (Docker 없이, systemd)

```bash
sudo apt install -y postgresql nginx certbot python3-certbot-nginx
```

Node.js 22는 [nodejs.org](https://nodejs.org/) 안내나 nvm으로 설치합니다.

```bash
sudo -u postgres psql -c "CREATE USER neonfall WITH PASSWORD 'strong-password';" -c "CREATE DATABASE neonfall OWNER neonfall;"
```

```bash
sudo useradd -r -m -d /opt/neonfall neonfall && sudo -u neonfall git clone <저장소 주소> /opt/neonfall
```

```bash
cd /opt/neonfall && sudo -u neonfall npm ci --omit=dev
```

`.env` 를 작성합니다(`DATABASE_URL`, `JWT_SECRET`, `NODE_ENV=production`, `TRUST_PROXY=1`).

```bash
sudo cp deploy/neonfall.service /etc/systemd/system/ && sudo systemctl daemon-reload && sudo systemctl enable --now neonfall
```

`neonfall.service` 는 시작 전에 `prisma migrate deploy` 를 실행하고, 죽으면 3초 뒤 자동 재시작합니다.
로그는 `journalctl -u neonfall -f` 로 봅니다. nginx와 certbot 설정은 A의 4단계와 같습니다.

---

## C. PaaS (Render / Railway / Fly.io 등)

**Render는 버튼 한 번으로 됩니다.** 저장소에 `render.yaml` 이 있어서
[Deploy to Render](https://render.com/deploy?repo=https://github.com/h3sture-max/neonfall) 를 누르면 웹 서비스와 PostgreSQL이 함께 만들어지고 아래 설정이 자동으로 채워집니다.
(비공개 저장소라면 Render에서 GitHub 계정을 연결하고 이 저장소 접근을 허용해야 합니다.)

PaaS는 HTTPS 인증서와 WebSocket 프록시를 플랫폼이 대신 처리해 주므로 nginx가 필요 없습니다.
"관리형 PostgreSQL"을 함께 만들고 그 연결 문자열을 `DATABASE_URL` 로 넣으면 됩니다.

| 설정 | 값 |
|---|---|
| Build command | `npm ci && npx prisma generate` |
| Start command | `npx prisma migrate deploy && node server/server.js` |
| Health check path | `/healthz` |
| 환경 변수 | `NODE_ENV=production`, `JWT_SECRET`, `DATABASE_URL`, `TRUST_PROXY=1` |
| 인스턴스 수 | **1개** (아래 "확장" 참고) |

Dockerfile을 인식하는 플랫폼(Fly.io, Railway 등)은 저장소의 `Dockerfile` 을 그대로 써도 됩니다.
WebSocket 지원이 꺼져 있는 플랫폼이라도 Socket.IO가 HTTP 롱폴링으로 자동 전환되어 동작하지만, 지연이 커지므로 WebSocket을 지원하는 플랜을 권장합니다.

---

## D. 싱글 플레이 전용 정적 사이트 (GitHub Pages)

`.github/workflows/pages.yml` 이 `master` 에 push될 때마다 `npm run build:static` 결과(`dist/`)를 GitHub Pages에 올립니다.
이 빌드는 `client/js/config.js` 를 `offline: true` 로 바꿔서, 서버 연결을 시도하지 않고 온라인 메뉴는 잠금 표시와 안내만 보여 줍니다.
저장소 Settings → Pages 의 Source가 **GitHub Actions** 로 되어 있어야 합니다.

## 배포 후 점검 목록

- [ ] `https://도메인/healthz` → `{"ok":true}`
- [ ] 브라우저 개발자 도구 → Network → `socket.io` 요청이 `wss://` 이고 상태 `101 Switching Protocols`
- [ ] 회원가입 후 새로고침해도 로그인이 유지됨(쿠키 `nf_session` 에 Secure, HttpOnly 표시)
- [ ] 시크릿 창 두 개로 방 만들기 → 참가 → 게임 시작 → 결과 화면까지 진행
- [ ] `http://` 로 접속하면 `https://` 로 이동

## 확장(서버 여러 대)에 대해

현재 방과 게임 상태는 **서버 프로세스 메모리**에 있습니다. 한 식당의 주방이 하나라서 모든 주문이 그 주방을 거쳐야 하는 것과 같습니다.
그래서 인스턴스는 **1대**로 운영해야 합니다(동시 접속 수백 명 규모는 한 대로 충분합니다).
여러 대로 늘리려면 Socket.IO Redis 어댑터, 같은 방 사용자를 같은 서버로 보내는 sticky session, 방·매칭 상태 공유가 필요하며, 이 프로젝트에는 아직 구현되어 있지 않습니다.
