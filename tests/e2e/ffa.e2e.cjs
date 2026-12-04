// End-to-end browser test: 4 guests + 1 spectator in an FFA room, then a 2v2 team game,
// then the multiplayer replay viewer.
// Usage: start the server (npm run dev) then: node tests/e2e/ffa.e2e.cjs [baseUrl] [screenshotDir]
const { chromium } = require('playwright');
const BASE = process.argv[2] || 'http://localhost:3000';
const OUT = process.argv[3] || null;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const browser = await chromium.launch();
  const errors = [];
  const shot = (p, n) => OUT && p.screenshot({ path: `${OUT}/${n}.png` });
  async function guest(name) {
    const ctx = await browser.newContext({ viewport: { width: 1400, height: 860 } });
    const p = await ctx.newPage();
    p.label = name;
    p.on('pageerror', (e) => errors.push(`${name}: ${e.message}`));
    await p.goto(`${BASE}/#/lobby`);
    await p.waitForFunction(() => document.querySelector('#online-count')?.textContent?.includes('online'), null, { timeout: 8000 }).catch(() => {});
    await sleep(600);
    return p;
  }
  const players = [];
  for (const n of ['P1', 'P2', 'P3', 'P4']) players.push(await guest(n));
  const [host] = players;
  const spec = await guest('Watcher');

  // host creates a room
  await host.fill('#create-room-form [name=name]', 'E2E FFA');
  await host.click('#create-room-form button[type=submit]');
  await host.waitForURL(/#\/room\//);
  const code = (await host.textContent('#room-code')).trim();
  for (const p of players.slice(1)) {
    await p.fill('#join-code-form [name=code]', code);
    await p.click('#join-code-form button[type=submit]');
    await p.waitForURL(/#\/room\//);
  }
  await spec.fill('#join-code-form [name=code]', code);
  await spec.click('#join-code-form button[type=submit]');
  await spec.waitForURL(/#\/room\//);
  await sleep(400);
  await spec.click('#room-spectate');
  await sleep(600);
  const count = await host.textContent('#room-count');
  const specs = await host.textContent('#room-spectators');
  console.log('room count:', count, '| spectators:', specs);

  async function playGame(tag, maxMs = 40000) {
    await host.click('#room-start');
    for (const p of players) await p.waitForURL(/#\/game\/versus/, { timeout: 10000 });
    await spec.waitForURL(/#\/game\/versus/, { timeout: 10000 }).catch(() => errors.push('spectator did not enter game view'));
    await sleep(3400);
    for (const p of players) await p.click('body');
    // P2..P4 dump pieces at different speeds; P1 plays slowly so it should win.
    const t0 = Date.now();
    let i = 0;
    while (Date.now() - t0 < maxMs) {
      const over = await host.evaluate(() => /VICTORY|DEFEAT|WIN|LOSE|#1/.test(document.querySelector('#board-overlay')?.textContent || ''));
      if (over) break;
      for (let k = 1; k < players.length; k++) if (i % k === 0) await players[k].keyboard.press('Space').catch(() => {});
      if (i % 6 === 0) { await host.keyboard.press(i % 12 ? 'ArrowLeft' : 'ArrowRight'); await host.keyboard.press('Space'); }
      if (i === 25) { await shot(host, `${tag}-mid`); await shot(spec, `${tag}-spectator`); }
      i++;
      await sleep(60);
    }
    await sleep(1500);
    await shot(host, `${tag}-result`);
    return (await host.textContent('#board-overlay')).replace(/\s+/g, ' ');
  }

  const ffa = await playGame('ffa');
  console.log('FFA result:', ffa.slice(0, 220));
  const specView = await spec.evaluate(() => ({ url: location.hash, opponents: document.querySelectorAll('.opp, .opponent, [data-opponent]').length }));
  console.log('spectator view:', specView);

  // back to the room, switch to teams
  for (const p of [...players, spec]) {
    await p.goto(`${BASE}/#/room/${code}`);
  }
  await sleep(800);
  const replayBtn = await host.$('#room-results button');
  await host.selectOption('#room-settings select >> nth=1', 'teams');
  await sleep(600);
  const teamText = await host.textContent('#room-players');
  console.log('teams lobby:', teamText.replace(/\s+/g, ' ').slice(0, 200));
  await shot(host, 'teams-lobby');
  const teams = await playGame('teams');
  console.log('TEAMS result:', teams.slice(0, 220));

  // replay viewer from the room's last results
  await host.goto(`${BASE}/#/room/${code}`);
  await sleep(800);
  let replayOk = false;
  const btn = await host.$('#room-results button');
  if (btn) {
    await btn.click();
    await host.waitForURL(/#\/game\/replay/, { timeout: 8000 }).catch(() => {});
    await sleep(2500);
    const opts = await host.$$eval('#rp-player option', (o) => o.map((x) => x.textContent));
    const time = await host.textContent('#rp-time');
    console.log('replay players:', opts, 'time:', time);
    await shot(host, 'replay');
    replayOk = opts.length >= 4 && /\d/.test(time);
  }

  const ok = /#?1|VICTORY|승리/.test(ffa) && teams.length > 0 && count.includes('4') && /Guest\d+/.test(specs) && replayOk && !!replayBtn;
  console.log(ok ? 'E2E FFA/TEAMS: PASS' : 'E2E FFA/TEAMS: FAIL', errors);
  await browser.close();
  process.exit(ok && !errors.length ? 0 : 1);
})();
