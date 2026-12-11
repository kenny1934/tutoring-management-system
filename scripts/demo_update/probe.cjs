/* Verify the real pinned browser runtime without a server, network or token. */
const path = require('node:path');
const assert = require('node:assert/strict');
const { chromium } = require(path.resolve(__dirname, '../../webapp/frontend/node_modules/playwright'));

(async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.setContent('<main><h1>Demo browser ready</h1></main>');
    assert.equal(await page.locator('h1').innerText(), 'Demo browser ready');
    console.log(JSON.stringify({ browserRuntime: 'passed' }));
  } finally { await browser.close(); }
})().catch(() => {
  console.error('The isolated browser runtime probe failed.');
  process.exitCode = 1;
});
