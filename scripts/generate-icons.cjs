// Renders the app icons (PNG) used by the web app manifest from the logo design.
// Usage: node scripts/generate-icons.cjs   (needs Playwright + Chromium)
const { chromium } = require('playwright');
const path = require('node:path');

const OUT = path.join(__dirname, '..', 'client', 'assets', 'icons');
// pad: fraction of the canvas kept empty around the mark (maskable icons need a safe zone)
const svg = (pad, rounded) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">
  <defs><radialGradient id="g" cx="50%" cy="40%" r="70%"><stop offset="0" stop-color="#1a2140"/><stop offset="1" stop-color="#0a0d16"/></radialGradient></defs>
  <rect width="100" height="100" rx="${rounded ? 22 : 0}" fill="url(#g)"/>
  <g transform="translate(50 50) scale(${(1 - pad * 2) * 0.62}) rotate(45) translate(-50 -50)">
    <rect x="10" y="10" width="38" height="38" rx="4" fill="#5ef0ff"/>
    <rect x="52" y="10" width="38" height="38" rx="4" fill="#ff4fd8"/>
    <rect x="10" y="52" width="38" height="38" rx="4" fill="#ffd23f"/>
    <rect x="52" y="52" width="38" height="38" rx="4" fill="#5ef0ff"/>
  </g></svg>`;

const icons = [
  { file: 'icon-192.png', size: 192, pad: 0.06, rounded: true },
  { file: 'icon-512.png', size: 512, pad: 0.06, rounded: true },
  { file: 'maskable-512.png', size: 512, pad: 0.16, rounded: false },
  { file: 'apple-touch-icon.png', size: 180, pad: 0.1, rounded: false },
];

(async () => {
  const fs = require('node:fs');
  fs.mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch();
  const page = await browser.newPage();
  for (const i of icons) {
    await page.setViewportSize({ width: i.size, height: i.size });
    await page.setContent(`<html><body style="margin:0;background:transparent">${svg(i.pad, i.rounded).replace('<svg ', `<svg width="${i.size}" height="${i.size}" `)}</body></html>`);
    await page.screenshot({ path: path.join(OUT, i.file), omitBackground: true, clip: { x: 0, y: 0, width: i.size, height: i.size } });
    console.log('wrote', i.file);
  }
  await browser.close();
})();
