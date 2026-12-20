/* Live checks receive a short-lived demo token only through stdin. */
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

async function unexpectedApiResponse(response) {
  if (response.status() < 400) return false;
  let body;
  try { body = await response.json(); } catch { return true; }
  return !expectedSeasonalResponse(response.url(), response.status(), body);
}

async function smoke(input) {
  const { chromium } = require(path.resolve(__dirname, '../../webapp/frontend/node_modules/playwright'));
  const browser = await chromium.launch();
  const routes = ['/', '/sessions', '/students', `/students/${input.studentId}`,
    `/sessions/${input.sessionId}`, '/billing', '/admin/renewals', '/admin/autopay', '/whats-new'];
  let checks = 0;
  try {
    for (const mobile of [false, true]) {
      for (const route of routes) {
        // Keep navigation retries and browser response identifiers from an old
        // document out of the next page's result. Workers must not bypass the
        // interception which enforces read-only requests and candidate routing.
        const context = await browser.newContext({
          viewport: { width: mobile ? 390 : 1440, height: mobile ? 844 : 1000 },
          hasTouch: mobile, isMobile: mobile, colorScheme: mobile ? 'dark' : 'light',
          serviceWorkers: 'block',
        });
        const hostname = new URL(input.frontend).hostname;
        await context.addCookies([{ name: 'access_token', value: input.token,
          domain: hostname, path: '/', httpOnly: true, secure: true, sameSite: 'Lax' }]);
        await context.addInitScript(theme => {
          // Prevent synthetic visits from generating analytics. Still reject every write below.
          window.__CSM_READ_ONLY_CHECK__ = true;
          localStorage.setItem('theme', theme);
        }, mobile ? 'dark' : 'light');
        let blocked = 0, proxyErrors = 0, failures = 0;
        const pending = new Set();
        await context.route('**/*', async intercepted => {
          const request = intercepted.request(), url = new URL(request.url());
          if (!readMethod(request.method())) {
            blocked++;
            return intercepted.abort();
          }
          if (url.hostname === hostname && url.pathname.startsWith('/api/')) {
            const work = (async () => {
              // Candidate mode targets the candidate backend. After promotion,
              // the unchanged frontend URL exercises its actual compiled rewrite.
              const target = input.backend ? new URL(url.pathname + url.search, input.backend) : url;
              const headers = await request.allHeaders();
              delete headers.host;
              delete headers[':authority'];
              headers.cookie = 'access_token=' + input.token;
              try {
                const response = await intercepted.fetch({ url: target.href, headers });
                // Read the complete HTTP response here, before delivery. A CDP
                // response-body lookup can become unavailable after navigation.
                // The exact endpoint/status/body exception remains unchanged.
                if (await unexpectedApiResponse(response)) failures++;
                await intercepted.fulfill({ response });
              } catch {
                proxyErrors++;
                await intercepted.abort().catch(() => {});
              }
            })();
            pending.add(work);
            try { await work; } finally { pending.delete(work); }
            return;
          }
          if (!allowedOrigin(url.hostname, hostname)) {
            blocked++;
            return intercepted.abort();
          }
          return intercepted.continue();
        });
        const page = await context.newPage();
        let errors = 0;
        page.on('pageerror', () => errors++);
        const response = await page.goto(input.frontend + route, { waitUntil: 'domcontentloaded', timeout: 60000 });
        await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {});
        await page.waitForTimeout(600);
        await Promise.all([...pending]);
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
        await context.close();
      }
    }
    console.log(JSON.stringify({ passed: true, browserChecks: checks }));
  } finally { await browser.close(); }
}

module.exports = { expectedSeasonalResponse, readMethod, allowedOrigin, unexpectedApiResponse };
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
