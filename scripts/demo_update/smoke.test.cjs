const { test } = require('node:test');
const assert = require('node:assert/strict');
const { expectedSeasonalResponse, readMethod, allowedOrigin, unexpectedApiResponse } = require('./smoke.cjs');

test('only the exact documented off-season response is expected', () => {
  const url = 'https://demo.invalid/api/summer/public/config';
  assert.equal(expectedSeasonalResponse(url, 404, { detail: 'No active summer course found' }), true);
  for (const [target, status, body] of [
    [url, 500, { detail: 'No active summer course found' }],
    [url, 403, { detail: 'No active summer course found' }],
    [url, 404, { detail: 'Not Found' }],
    [url, 404, null],
    [url, 404, { detail: 'No active summer course found', error: 'unexpected' }],
    ['https://demo.invalid/api/students', 404, { detail: 'No active summer course found' }],
  ]) assert.equal(expectedSeasonalResponse(target, status, body), false);
});

test('browser verification refuses every data-changing method', () => {
  for (const method of ['GET', 'HEAD', 'OPTIONS']) assert.equal(readMethod(method), true);
  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE', 'CONNECT']) assert.equal(readMethod(method), false);
});

test('public weather and fonts are allowed while other app origins remain blocked', () => {
  const frontend = 'demo.example.invalid';
  for (const hostname of [frontend, 'api.open-meteo.com', 'fonts.gstatic.com', 'lh3.googleusercontent.com'])
    assert.equal(allowedOrigin(hostname, frontend), true);
  for (const hostname of ['production.example.invalid', 'other-service.run.app', 'api.open-meteo.com.attacker.invalid'])
    assert.equal(allowedOrigin(hostname, frontend), false);
});

test('HTTP response validation retains the exact seasonal exception before browser delivery', async () => {
  const url = 'https://demo.invalid/api/summer/public/config';
  for (const [status, body, expected] of [
    [404, { detail: 'No active summer course found' }, false],
    [404, { detail: 'Not Found' }, true],
    [403, { detail: 'No active summer course found' }, true],
    [500, { detail: 'No active summer course found' }, true],
    [404, { detail: 'No active summer course found', extra: true }, true],
  ]) assert.equal(await unexpectedApiResponse({ url: () => url, status: () => status, json: async () => body }), expected);
  assert.equal(await unexpectedApiResponse({ url: () => url, status: () => 404,
    json: async () => { throw new Error('unreadable body'); } }), true);
});
