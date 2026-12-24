// Opens the built site once and fails unless the baked rooms come up without an error.   SITE=… node scripts/bake/boot.cjs
const { chromium } = require('playwright');
(async () => {
  const b = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const p = await b.newPage({ viewport: { width: 320, height: 240 } });
  const errors = [];
  p.on('pageerror', (e) => errors.push(e.message));
  p.on('console', (m) => { if (/Baked rooms not shown|No bounced light/.test(m.text())) errors.push(m.text()); });
  await p.goto(`${process.env.SITE || 'http://localhost:4173'}/#/room`);
  await p.waitForFunction(() => window.__gallery, null, { timeout: 180000 });
  const baked = await p.evaluate(() => Boolean(window.__gallery.baked));
  await b.close();
  if (!baked || errors.length) { console.error('The baked rooms do not come up:', errors); process.exit(1); }
  console.log('The baked rooms come up.');
})();
