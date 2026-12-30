import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { parseIssue } from '../scripts/notices.js';

for (const [type, file] of [
  ['maintenance', 'maintainance-event'],
  ['outage', 'outage'],
]) {
  test(type + ' requires a label and completed fields before publication', () => {
    const template = readFileSync('.github/ISSUE_TEMPLATE/' + file + '.md', 'utf8');
    assert.doesNotMatch(template, /^labels:/m);
    const body = template.slice(template.indexOf('<!--'));
    assert.throws(() =>
      parseIssue(
        { body, body_html: '', title: 'Test', state: 'open', created_at: new Date().toISOString() },
        Date.now(),
        type,
      ),
    );
  });
}

test('publishing handles only notice label events and flags skips after publication', () => {
  const workflow = readFileSync('.github/workflows/publish.yml', 'utf8');
  const build = workflow.split('  build:')[1].split('    steps:')[0];
  assert.match(build, /github.event_name != 'issues'/);
  assert.match(build, /github.event.action == 'unlabeled'/);
  for (const label of ['maintenance', 'outage']) {
    assert.ok(build.includes("contains(github.event.issue.labels.*.name, '" + label + "')"));
    assert.ok(build.includes("github.event.label.name == '" + label + "'"));
  }
  assert.match(workflow, /skipped:.*steps.notices.outputs.skipped/);
  assert.match(workflow, /pages\/builds[\s\S]+needs.build.outputs.skipped[\s\S]+exit 1/);
});

test('the build writes valid notices and sends the skip count to the publish job', async (t) => {
  const { mkdtempSync, mkdirSync, rmSync } = await import('node:fs');
  const { execFileSync } = await import('node:child_process');
  const { tmpdir } = await import('node:os');
  const dir = mkdtempSync(tmpdir() + '/notices-');
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(dir + '/dist');
  const script = new URL('../scripts/notices.js', import.meta.url);
  const mock = `
    const issue = {number: 1, user: {login: 'writer'}, state:'open', title:'Test',
      body_html: '<p>Details</p>', body:'<!--start: 2027-01-05T09:00:00Z-->'};
    globalThis.fetch = async url => Response.json(url.includes('collaborators/') ?
      {permission:'write'} : url.includes('labels=outage') ?
      [issue, {...issue, number: 2, body: ''}] : []);
  `;
  execFileSync(
    process.execPath,
    ['--import', 'data:text/javascript,' + encodeURIComponent(mock), script.pathname],
    { cwd: dir, env: { GITHUB_OUTPUT: dir + '/result' }, stdio: 'pipe' },
  );
  assert.equal(readFileSync(dir + '/result', 'utf8'), 'skipped=1\n');
  const notices = JSON.parse(readFileSync(dir + '/dist/notices.json'));
  assert.deepEqual(
    notices.map((n) => n.title),
    ['Test'],
  );
});
