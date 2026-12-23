import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { message } from './site.mjs';

const { GITHUB_REPOSITORY: repo, PR: pr, SITE: site, GITHUB_EVENT_PATH } = process.env;
const sha = JSON.parse(readFileSync(GITHUB_EVENT_PATH)).workflow_run.head_sha;
const api = (...args) => execFileSync('gh', ['api', ...args], { encoding: 'utf8' });
const comments = `repos/${repo}/issues/${pr}/comments`;
const id = api(
  comments,
  '--paginate',
  '--jq',
  '.[] | select(.user.login == "github-actions[bot]" and (.body | startswith("<!-- psv-docs-preview -->"))) | .id',
)
  .trim()
  .split('\n')[0];
const pull = JSON.parse(api(`repos/${repo}/pulls/${pr}`));
if (pull.state === 'closed') {
  if (id) api('-X', 'DELETE', `repos/${repo}/issues/comments/${id}`);
} else if (process.env.ACTION === 'preview') {
  // A newer push can arrive during deployment. Report the build now live at this URL.
  const body = message(site, pr, sha, JSON.parse(readFileSync('changes.json')));
  api(
    '-X',
    id ? 'PATCH' : 'POST',
    id ? `repos/${repo}/issues/comments/${id}` : comments,
    '-f',
    'body=' + body,
  );
}
