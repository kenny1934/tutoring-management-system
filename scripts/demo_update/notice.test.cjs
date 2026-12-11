const { test } = require('node:test');
const assert = require('node:assert/strict');
const { report } = require('./notice.cjs');

function fixture() {
  const state = { issues: [], calls: [] };
  const github = {
    paginate: async () => state.issues,
    rest: { issues: {
      listForRepo: () => {},
      create: async value => {
        state.calls.push(['create', value]);
        state.issues.push({ ...value, number: 1, state: 'open', user: { login: 'github-actions[bot]' } });
      },
      update: async value => {
        state.calls.push(['update', value]);
        Object.assign(state.issues.find(issue => issue.number === value.issue_number), value);
      },
    } },
  };
  return { state, github, context: { repo: { owner: 'example', repo: 'repo' }, runId: 1 } };
}

test('repeated failure creates one issue and does not repeat the notification', async () => {
  const { state, github, context } = fixture();
  const result = { status: 'held', source: 'a'.repeat(40), stage: 'preflight', reason: 'Schema review required.' };
  await report(github, context, result);
  await report(github, { ...context, runId: 2 }, result);
  assert.equal(state.issues.length, 1);
  assert.equal(state.calls.length, 1);
  assert.equal(state.calls[0][0], 'create');
});

test('a new reason updates the same issue; recovery closes it', async () => {
  const { state, github, context } = fixture();
  await report(github, context, { status: 'failed', source: 'a', stage: 'smoke', reason: 'Check failed.' });
  await report(github, context, { status: 'held', source: 'b', stage: 'preflight', reason: 'New review.' });
  assert.equal(state.issues.length, 1);
  assert.equal(state.calls.length, 2);
  await report(github, context, { status: 'updated' });
  assert.equal(state.issues[0].state, 'closed');
});

test('an unresolved recovery failure cannot close the issue', async () => {
  const { state, github, context } = fixture();
  await report(github, context, { status: 'current', stage: 'smoke', recovery_failed: true, reason: 'Review recovery.' });
  assert.equal(state.issues[0].state, 'open');
});
