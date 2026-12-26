import { execFileSync } from 'node:child_process';
import { appendFileSync, readFileSync } from 'node:fs';

const run = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH)).workflow_run;
const repo = process.env.GITHUB_REPOSITORY;
function plan() {
  if (run.event !== 'pull_request') {
    // An unrelated main commit doesn't invalidate the last docs build.
    const changed = execFileSync(
      'git',
      [
        'diff',
        '--name-only',
        run.head_sha,
        'HEAD',
        '--',
        'docs',
        'packages/demo-tests/customer-walkthrough',
        'packages/tools/example',
        'packages/core/README.md',
        'packages/core/skills/psv-test-writing/references/appearances.md',
        '.github/workflows/docs.yml',
        '.github/workflows/docs-publish.yml',
      ],
      { encoding: 'utf8' },
    );
    if (!changed) return 'action=production';
    return;
  }
  // workflow_run.pull_requests can be empty, especially after a squash merge.
  const pr = /^Docs PR ([1-9]\d*)$/.exec(run.display_title)?.[1];
  if (!pr) throw Error('Missing documentation PR number');
  const pull = JSON.parse(execFileSync('gh', ['api', `repos/${repo}/pulls/${pr}`]));
  if (pull.head.repo?.full_name !== repo) return;
  if (pull.state === 'closed') {
    const files = execFileSync('git', ['branch', '-r', '--list', 'origin/gh-pages'], {
      encoding: 'utf8',
    });
    if (!files.trim()) return;
    return `action=remove\npr=${pr}`;
  }
  if (pull.head.sha !== run.head_sha || pull.head.ref !== run.head_branch) return;
  return `action=preview\npr=${pr}`;
}
const output = plan();
if (output) appendFileSync(process.env.GITHUB_OUTPUT, output + '\n');
else console.log('No current deployment for this run.');
