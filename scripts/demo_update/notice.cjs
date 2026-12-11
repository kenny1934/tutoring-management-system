/* Keep failure messages useful without copying cloud output or demo data. */
const fs = require('node:fs');
const path = require('node:path');
const marker = '<!-- csm-demo-update ';

function loadResult(directory) {
  const file = path.join(directory, 'result.json');
  if (fs.existsSync(file)) return JSON.parse(fs.readFileSync(file, 'utf8'));
  const journal = path.join(directory, 'state.json');
  const state = fs.existsSync(journal) ? JSON.parse(fs.readFileSync(journal, 'utf8')) : {};
  return { status: 'failed', source: state.source || null, stage: state.stage || 'setup',
    reason: 'Demo automation did not finish. Check its cloud identity, runner configuration and recovery step.' };
}

async function report(github, context, result) {
  const issues = await github.paginate(github.rest.issues.listForRepo, {
    ...context.repo, state: 'all', creator: 'github-actions[bot]', per_page: 100,
  });
  const issue = issues.find(item => !item.pull_request && item.user?.login === 'github-actions[bot]' && item.body?.includes(marker));
  const attention = !['updated', 'current'].includes(result.status) || result.recovery_failed;
  if (!attention) {
    if (issue?.state === 'open') await github.rest.issues.update({ ...context.repo,
      issue_number: issue.number, state: 'closed', state_reason: 'completed' });
    return;
  }
  const metadata = JSON.stringify({ source: result.source, stage: result.stage });
  const stable = `${marker}${metadata} -->\nThe demo update needs review.\n\n` +
    `${result.reason}\n\nProduction commit: ${result.source || 'not resolved'}.\n` +
    `Stage: ${result.stage}.\n\n` +
    'Automatic migrations and data refreshes are disabled. Review the cause, then use the manual retry input if needed.';
  // Keep the first run link on identical holds. Repeated scheduled checks
  // neither edit the same issue again nor notify through new comments.
  if (issue?.state === 'open' && issue.body.startsWith(stable + '\n\n')) return;
  const body = stable + '\n\n' +
    `[Workflow run](https://github.com/${context.repo.owner}/${context.repo.repo}/actions/runs/${context.runId})`;
  if (issue) await github.rest.issues.update({ ...context.repo,
    issue_number: issue.number, state: 'open', body });
  else await github.rest.issues.create({ ...context.repo,
    title: 'Demo update needs attention', body });
}

module.exports = { report, loadResult, marker };
