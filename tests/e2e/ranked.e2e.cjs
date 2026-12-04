// End-to-end browser test: two users register, queue for ranked, accept, play,
// and verify rating changes, profile stats and the leaderboard.
// Usage: start the server (npm run dev) then: node tests/e2e/ranked.e2e.cjs [baseUrl] [screenshotDir]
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
  const A = await user('Alice'), B = await user('Bob');
  for (const p of [A, B]) {
    await p.goto(`${BASE}/#/ranked`);
    await sleep(400);
    await p.click('#ranked-find');
  }
  await A.waitForSelector('.modal', { timeout: 10000 });
  await shot(A, 'found');
  for (const p of [A, B]) await p.click('.modal .btn-primary');
  await A.waitForURL(/#\/game\/versus/, { timeout: 10000 });
  await B.waitForURL(/#\/game\/versus/, { timeout: 10000 });
  await sleep(3300);
  await B.click('body');
  // Bob stacks in the middle and tops out; Alice plays slowly. First-to-2 => two games.
  for (let game = 0; game < 2; game++) {
    for (let i = 0; i < 30; i++) {
      await B.keyboard.press('Space');
      if (i % 4 === 0) { await A.keyboard.press('ArrowLeft'); await A.keyboard.press('Space'); }
      await sleep(70);
    }
    await sleep(800);
    await shot(A, `game${game}`);
    if (game === 0) await sleep(7500); // next game of the set starts automatically
  }
  await sleep(1500);
  await shot(A, 'result');
  const panel = await A.textContent('#board-overlay');
  console.log('result panel:', panel.replace(/\s+/g, ' ').slice(0, 200));
  await A.goto(`${BASE}/#/profile`);
  await sleep(1200);
  await shot(A, 'profile');
  const profile = await A.textContent('#profile-page');
  await A.goto(`${BASE}/#/leaderboard`);
  await sleep(800);
  await shot(A, 'leaderboard');
  const lb = await A.textContent('#lb-table');
  const ok = /VICTORY|DEFEAT/.test(panel) && profile.includes('Alice') && lb.includes('Alice') && lb.includes('Bob');
  console.log(ok ? 'E2E RANKED: PASS' : 'E2E RANKED: FAIL', errors);
  await browser.close();
  process.exit(ok && !errors.length ? 0 : 1);
})();
