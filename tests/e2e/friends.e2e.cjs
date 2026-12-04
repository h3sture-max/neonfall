// End-to-end browser test: friend request/accept through the profile UI, then a friend
// invite into a password-protected private room (invite lets the friend in without the password).
// Usage: start the server (npm run dev) then: node tests/e2e/friends.e2e.cjs [baseUrl] [screenshotDir]
const { chromium } = require('playwright');
const BASE = process.argv[2] || 'http://localhost:3000';
const OUT = process.argv[3] || null;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const rnd = () => Math.random().toString(36).slice(2, 8);

(async () => {
  const browser = await chromium.launch();
  const errors = [];
  const shot = (p, n) => OUT && p.screenshot({ path: `${OUT}/${n}.png` });
  async function user(name) {
    const ctx = await browser.newContext({ viewport: { width: 1400, height: 860 } });
    const p = await ctx.newPage();
    p.on('pageerror', (e) => errors.push(`${name}: ${e.message}`));
    await p.goto(`${BASE}/#/auth`);
    await p.click('[data-auth=register]');
    p.uname = `e2e_${rnd()}`;
    await p.fill('#auth-form [name=username]', p.uname);
    await p.fill('#auth-form [name=nickname]', name);
    await p.fill('#auth-form [name=password]', 'testpass123');
    await p.click('#auth-submit');
    await p.waitForSelector('.user-chip');
    await sleep(500);
    return p;
  }
  const A = await user('Carol'), B = await user('Dave');
  const checks = {};

  // Carol sends a request by username
  await A.goto(`${BASE}/#/profile`);
  await A.waitForSelector('input[name=q]');
  await A.fill('input[name=q]', B.uname);
  await A.press('input[name=q]', 'Enter');
  await sleep(800);
  checks.outgoing = (await A.textContent('#profile-page')).includes('보낸 요청');

  // Dave sees the incoming request and accepts
  await B.goto(`${BASE}/#/profile`);
  await B.waitForSelector('text=받은 요청', { timeout: 5000 }).catch(() => {});
  await sleep(1500);
  if (process.env.DEBUG) console.log('DEBUG B profile:', (await B.textContent('#profile-page')).slice(-300), B.url());
  await B.click('#profile-page button:has-text("수락")');
  await sleep(800);
  checks.friends = (await B.textContent('#profile-page')).includes('Carol');
  await shot(B, 'friends');

  // Carol creates a private room with a password and invites Dave
  await A.goto(`${BASE}/#/lobby`);
  await A.fill('#create-room-form [name=name]', 'Secret room');
  await A.check('#create-room-form [name=isPrivate]');
  await A.fill('#create-room-form [name=password]', 'hunter22');
  await A.click('#create-room-form button[type=submit]');
  await A.waitForURL(/#\/room\//);
  await B.goto(`${BASE}/#/menu`);
  await sleep(300);
  // the private room must not be listed publicly
  await B.goto(`${BASE}/#/lobby`);
  await sleep(700);
  checks.hidden = !(await B.textContent('#room-list')).includes('Secret room');

  await A.click('#room-invite');
  await A.waitForSelector('.modal button:has-text("초대")');
  await A.click('.modal button:has-text("초대")');
  await sleep(300);
  await A.keyboard.press('Escape');
  // Dave gets an invite toast and joins with one click (no password prompt)
  await B.waitForSelector('.toast button:has-text("참가")', { timeout: 5000 });
  await shot(B, 'invite-toast');
  await B.click('.toast button:has-text("참가")');
  await B.waitForURL(/#\/room\//, { timeout: 5000 }).catch(() => {});
  await sleep(600);
  checks.joined = (await A.textContent('#room-players')).includes('Dave');

  // chat
  await B.fill('#room-chat-form input', 'hello <b>xss</b>');
  await B.press('#room-chat-form input', 'Enter');
  await sleep(500);
  const chatHtml = await A.innerHTML('#room-chat');
  checks.chatEscaped = chatHtml.includes('&lt;b&gt;xss&lt;/b&gt;');
  await shot(A, 'room-private');

  const ok = Object.values(checks).every(Boolean);
  console.log('checks:', checks);
  console.log(ok ? 'E2E FRIENDS: PASS' : 'E2E FRIENDS: FAIL', errors);
  await browser.close();
  process.exit(ok && !errors.length ? 0 : 1);
})();
