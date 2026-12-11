/* Exercise the pinned browser and real HTTP response handling without credentials. */
const path = require('node:path');
const http = require('node:http');
const assert = require('node:assert/strict');
const { chromium } = require(path.resolve(__dirname, '../../webapp/frontend/node_modules/playwright'));
const { unexpectedApiResponse } = require('./smoke.cjs');

(async () => {
  // This synthetic server lives only on the browser container's loopback.
  // It is not the app and has no database, account or cloud configuration.
  const server = http.createServer((request, response) => {
    response.setHeader('Content-Type', 'application/json');
    if (request.url === '/api/summer/public/config') {
      response.statusCode = 404;
      response.end(JSON.stringify({ detail: 'No active summer course found' }));
    } else if (request.url === '/api/server-error') {
      response.statusCode = 500;
      response.end(JSON.stringify({ detail: 'Synthetic server error' }));
    } else if (request.url === '/api/missing') {
      response.statusCode = 404;
      response.end(JSON.stringify({ detail: 'Not Found' }));
    } else {
      response.setHeader('Content-Type', 'text/html');
      response.end('<main>Demo browser ready</main>');
    }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  let browser;
  try {
    browser = await chromium.launch();
    for (const [endpoint, expected] of [
      ['/api/summer/public/config', false], ['/api/server-error', true], ['/api/missing', true],
    ]) {
      const context = await browser.newContext({ serviceWorkers: 'block' });
      let verdict;
      await context.route('**/api/**', async route => {
        const response = await route.fetch();
        verdict = await unexpectedApiResponse(response);
        await route.fulfill({ response });
      });
      const page = await context.newPage();
      await page.goto(base);
      assert.equal(await page.locator('main').innerText(), 'Demo browser ready');
      await page.evaluate(endpoint => fetch(endpoint).then(response => response.status), endpoint);
      assert.equal(verdict, expected);
      await context.close();
      // The verdict is already known before the browser resource is disposed.
      assert.equal(verdict, expected);
    }
    console.log(JSON.stringify({ browserRuntime: 'passed', strictHttpResponseChecks: 3 }));
  } finally {
    if (browser) await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
})().catch(() => {
  console.error('The isolated browser/HTTP fixture probe failed.');
  process.exitCode = 1;
});
