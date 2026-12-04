// Runs every browser end-to-end scenario against a freshly started server.
// Usage: npm run test:e2e   (needs PostgreSQL from .env and Playwright with Chromium installed:
//        npm i -D playwright && npx playwright install chromium)
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
try {
  require.resolve('playwright');
} catch {
  console.error('Playwright가 설치되어 있지 않습니다. 먼저 실행하세요:\n  npm i -D playwright && npx playwright install chromium');
  process.exit(2);
}

const { createServer } = await import('../../server/server.js');
const srv = await createServer({ port: 0, quiet: true });
const base = `http://localhost:${srv.port}`;
const screenshots = process.env.E2E_SCREENSHOTS || '';
console.log(`server on ${base}`);

const scenarios = ['ranked.e2e.cjs', 'ffa.e2e.cjs', 'friends.e2e.cjs'];
const results = [];
for (const file of scenarios) {
  const started = Date.now();
  const code = await new Promise((resolve) => {
    const child = spawn(process.execPath, [path.join(dir, file), base, ...(screenshots ? [screenshots] : [])], { stdio: 'inherit' });
    child.on('exit', (c) => resolve(c ?? 1));
  });
  results.push({ file, ok: code === 0, seconds: Math.round((Date.now() - started) / 1000) });
}
await srv.close();
const { disconnectDb } = await import('../../server/database.js');
await disconnectDb();

console.log('\nE2E summary');
for (const r of results) console.log(`  ${r.ok ? 'PASS' : 'FAIL'}  ${r.file}  (${r.seconds}s)`);
process.exit(results.every((r) => r.ok) ? 0 : 1);
