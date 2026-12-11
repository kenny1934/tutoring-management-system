/* Live smoke checks receive a short-lived demo token only through stdin. */
const path = require('node:path');

function expectedSeasonalResponse(url, status, body) {
  return new URL(url).pathname === '/api/summer/public/config' && status === 404 &&
    body?.detail === 'No active summer course found' && Object.keys(body).length === 1;
}

function readMethod(method) {
  return ['GET', 'HEAD', 'OPTIONS'].includes(method);
}

function allowedOrigin(hostname, frontend) {
  return hostname === frontend || ['fonts.googleapis.com', 'fonts.gstatic.com', 'api.open-meteo.com'].includes(hostname) ||
    hostname.endsWith('.googleusercontent.com');
}

async function smoke(input) {
  const { chromium } = require(path.resolve(__dirname, '../../webapp/frontend/node_modules/playwright'));
  const browser = await chromium.launch();
  let checks = 0;
  try {
    for (const mobile of [false, true]) {
      const context = await browser.newContext({
        viewport: { width: mobile ? 390 : 1440, height: mobile ? 844 : 1000 },
        hasTouch: mobile, isMobile: mobile, colorScheme: mobile ? 'dark' : 'light',
      });
      const hostname = new URL(input.frontend).hostname;
      await context.addCookies([{ name: 'access_token', value: input.token,
        domain: hostname, path: '/', httpOnly: true, secure: true, sameSite: 'Lax' }]);
      await context.addInitScript(theme => localStorage.setItem('theme', theme), mobile ? 'dark' : 'light');
      let blocked = 0, proxyErrors = 0;
      await context.route('**/*', async route => {
        const request = route.request(), url = new URL(request.url());
        if (!readMethod(request.method())) {
          blocked++;
          return route.abort();
        }
        // Candidate API reads go to the candidate backend while both services
        // still send their normal traffic to the previous revisions. The
        // post-promotion check exercises the actual compiled frontend rewrite.
        if (url.hostname === hostname && url.pathname.startsWith('/api/') && input.backend) {
          const target = new URL(url.pathname + url.search, input.backend);
          const headers = await request.allHeaders();
          delete headers.host;
          delete headers[':authority'];
          headers.cookie = 'access_token=' + input.token;
          try {
            const response = await route.fetch({ url: target.href, headers });
            return route.fulfill({ response });
          } catch {
            proxyErrors++;
            return route.abort();
          }
        }
        const allowed = allowedOrigin(url.hostname, hostname);
        if (!allowed) {
          blocked++;
          return route.abort();
        }
        return route.continue();
      });
      const page = await context.newPage();
      for (const route of ['/', '/sessions', '/students', `/students/${input.studentId}`,
        `/sessions/${input.sessionId}`, '/billing', '/admin/renewals', '/admin/autopay', '/whats-new']) {
        let errors = 0, failures = 0;
        const responses = [];
        const onError = () => errors++;
        const onResponse = response => {
          if (!new URL(response.url()).pathname.startsWith('/api/') || response.status() < 400) return;
          responses.push((async () => {
            let body;
            try { body = await response.json(); } catch { /* An invalid body remains a failure. */ }
            if (!expectedSeasonalResponse(response.url(), response.status(), body)) failures++;
          })());
        };
        page.on('pageerror', onError); page.on('response', onResponse);
        const response = await page.goto(input.frontend + route, { waitUntil: 'domcontentloaded', timeout: 60000 });
        await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {});
        await page.waitForTimeout(600);
        await Promise.all(responses);
        const body = await page.locator('body').innerText();
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1);
        if (response.status() !== 200 || new URL(page.url()).pathname.startsWith('/login') ||
          body.length < 100 || /Application error|Something went wrong/i.test(body) ||
          errors || failures || overflow || blocked || proxyErrors || (route === '/whats-new' && !body.includes(input.version))) {
          const error = new Error('A signed-in demo page failed its read-only browser checks.');
          error.diagnostics = { mobile, route: route.replace(/\d+/g, ':id'), status: response.status(),
            signedIn: !new URL(page.url()).pathname.startsWith('/login'),
            hasContent: body.length >= 100, errors, failures, overflow, blocked, proxyErrors,
            versionMatches: route === '/whats-new' ? body.includes(input.version) : undefined };
          throw error;
        }
        checks++;
        page.off('pageerror', onError); page.off('response', onResponse);
      }
      await context.close();
    }
    console.log(JSON.stringify({ passed: true, browserChecks: checks }));
  } finally { await browser.close(); }
}

module.exports = { expectedSeasonalResponse, readMethod, allowedOrigin };
if (require.main === module) {
  let input = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', chunk => { input += chunk; });
  process.stdin.on('end', () => {
    smoke(JSON.parse(input)).catch(error => {
      console.error(JSON.stringify({ passed: false, check: error.diagnostics || 'browser operation failed' }));
      process.exitCode = 1;
    });
  });
}
