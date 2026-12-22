import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const ci = await readFile(new URL('../.github/workflows/ci.yml', import.meta.url), 'utf8');
const publish = await readFile(new URL('../.github/workflows/publish.yml', import.meta.url), 'utf8');
const allWorkflows = ci + '\n' + publish;
const actionRefs = [...allWorkflows.matchAll(/^\s*uses:\s*([^\s#]+)/gm)].map(match => match[1]);

assert.ok(actionRefs.length > 0, 'workflow must reference GitHub Actions');
for (const ref of actionRefs) {
  assert.match(ref, /^[^@]+@[0-9a-f]{40}$/, `Action must be pinned to a full commit SHA: ${ref}`);
}

assert.match(ci, /name: Upload sanitized replay report/);
const artifactBlock = ci.split('name: Upload sanitized replay report')[1] ?? '';
assert.match(artifactBlock, /path: autonava-replay-smoke-report\.html/);
assert.doesNotMatch(artifactBlock, /\.png|autonava-failures\//,
  'CI failure artifacts must not include screenshots or arbitrary failure directories');

assert.match(publish, /push:\s*tags:/);
assert.match(publish, /fetch-depth: 0/);
assert.match(publish, /git merge-base --is-ancestor "\$GITHUB_SHA" FETCH_HEAD/);
assert.match(publish, /commits\/\$\{GITHUB_SHA\}\/pulls/);
assert.match(publish, /state == "APPROVED"/);
assert.match(publish, /\.commit_id == \$head/);
assert.match(publish, /\.author_association == "OWNER"/);
assert.match(publish, /\.author_association == "MEMBER"/);
assert.match(publish, /\.author_association == "COLLABORATOR"/);
assert.match(publish, /collaborators\/\$\{APPROVER\}\/permission/);
assert.match(publish, /admin\|maintain\|write/);

// Mirror the release gate's trust requirements: an outside reviewer may
// approve a public PR, but cannot satisfy the release approval condition.
function isTrustedFinalHeadApproval(review, author, head, permission) {
  return review.state === 'APPROVED' && review.user.login !== author &&
    review.commit_id === head &&
    ['OWNER', 'MEMBER', 'COLLABORATOR'].includes(review.author_association) &&
    ['admin', 'maintain', 'write'].includes(permission);
}
const outsideApproval = {
  state: 'APPROVED', user: { login: 'drive-by-user' }, commit_id: 'final-head', author_association: 'NONE'
};
assert.equal(isTrustedFinalHeadApproval(outsideApproval, 'release-author', 'final-head', 'read'), false,
  'an outside approval must never satisfy the release gate');
const maintainerApproval = {
  state: 'APPROVED', user: { login: 'trusted-maintainer' }, commit_id: 'final-head', author_association: 'COLLABORATOR'
};
assert.equal(isTrustedFinalHeadApproval(maintainerApproval, 'release-author', 'final-head', 'write'), true,
  'a non-author collaborator with write permission may satisfy the release gate');
assert.match(publish, /npm@11\.5\.1/);
assert.match(publish, /id-token: write/);
assert.match(publish, /npm publish --tag "\$DIST_TAG"/);
assert.doesNotMatch(publish, /^\s*pull_request:/m, 'publish workflow must not run on pull_request events');
assert.doesNotMatch(publish, /^\s*workflow_dispatch:/m, 'publish workflow must not have an unreviewed manual trigger');

console.log('AutoNava CI and release workflow integrity smoke tests: PASS');
