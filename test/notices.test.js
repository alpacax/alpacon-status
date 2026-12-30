import assert from 'node:assert/strict';
import test from 'node:test';
import { loadNotices, parseIssue } from '../scripts/notices.js';

const now = Date.parse('2027-01-05T10:00:00Z');
const issue = {
  number: 1,
  created_at: '2027-01-04T09:00:00Z',
  user: { login: 'editor' },
  state: 'open',
  body: '<!--\nstart: 2027-01-05T09:00:00Z\nend: 2027-01-05T12:00:00Z\ncomponents: ai, ap1-api\n-->\nDetails',
  body_html: '<p>Details</p>',
};

test('reads only the initial comment and uses rendered GitHub content', () => {
  const notice = parseIssue(issue, now);
  assert.deepEqual(notice.components, ['ai', 'ap1-api']);
  assert.equal(notice.body_html, '<p>Details</p>');
  for (const body of [
    'text' + issue.body,
    issue.body.replace('01-05', '02-31'),
    issue.body.replace('09:', '12:'),
    issue.body.replace('end:', 'start:'),
  ]) {
    assert.throws(() => parseIssue({ ...issue, body }, now));
  }
});
test('a bad component skips one notice and logs only its position', async () => {
  const warnings = [];
  const bad = { ...issue, number: 2, body: issue.body.replace('ai,', 'unlisted,') };
  const result = await loadNotices(
    async (path) =>
      path.includes('labels=outage')
        ? []
        : path.startsWith('issues')
          ? [bad, issue]
          : { permission: 'write' },
    now,
    (msg) => warnings.push(msg),
  );
  assert.equal(result.length, 1);
  assert.deepEqual(warnings, ['Skipping maintenance issue #2: Unknown component at position 1']);
});
test('checks author permissions, exact bot login, pagination and issue type', async () => {
  const authored = (login, number) => ({ ...issue, user: { login }, number });
  const pages = [
    Array(100).fill(authored('stranger', 2)),
    [
      authored('eunyoung-agent[bot]', 3),
      authored('other[bot]', 4),
      authored('admin', 5),
      authored('write', 6),
      { ...issue, pull_request: {} },
    ],
  ];
  const result = await loadNotices(
    async (path) => {
      if (path.startsWith('issues')) return pages.shift() ?? [];
      return { permission: path.split('/')[1] };
    },
    now,
    () => {},
  );
  assert.equal(result.length, 3);
});
test('closed windows retain history, excluding canceled and expired time', () => {
  const closed = { ...issue, state: 'closed', closed_at: new Date(now).toISOString() };
  assert.equal(parseIssue(closed, now).end, closed.closed_at);
  assert.equal(parseIssue({ ...closed, closed_at: '2027-01-05T08:00:00Z' }, now), null);
  assert.equal(parseIssue(closed, Date.parse('2027-05-01')), null);
});

test('outage issues need a start, accept optional components and vanish when closed', () => {
  const notice = {
    ...issue,
    title: 'Sign-in issues',
    body: '<!--\nstart: 2027-01-05T09:00:00Z\n-->',
  };
  assert.deepEqual(parseIssue(notice, now, 'outage'), {
    type: 'outage',
    title: notice.title,
    body_html: issue.body_html,
    start: '2027-01-05T09:00:00Z',
    components: [],
  });
  const named = notice.body.replace('-->', 'components: ai\n-->');
  assert.deepEqual(parseIssue({ ...notice, body: named }, now, 'outage').components, ['ai']);
  assert.equal(parseIssue({ ...notice, state: 'closed' }, now, 'outage'), null);
  for (const body of [
    named.replace('ai', 'other'),
    named.replace('start:', 'when:'),
    named.replace('Z', ''),
  ])
    assert.throws(() => parseIssue({ ...notice, body }, now, 'outage'));
});
test('published maintenance retains the issue creation time', () => {
  const created_at = '2027-01-05T09:30:00Z';
  assert.equal(parseIssue({ ...issue, created_at }, now).created_at, created_at);
});

test('both labels use the same author checks and report invalid or unauthorized notices', async () => {
  const notice = { ...issue, body: '<!--\nstart: 2027-01-05T09:00:00Z\n-->', title: 'Test' };
  const warnings = [];
  const result = await loadNotices(
    async (path) => {
      if (path.includes('labels=maintenance')) return [issue];
      if (path.includes('labels=outage&state=open'))
        return [
          { ...notice, number: 2, user: { login: 'reader' } },
          { ...notice, number: 3, user: { login: 'eunyoung-agent[bot]' } },
          { ...notice, number: 4, body: '<!-- -->' },
          { ...notice, number: 5, state: 'closed' },
          { ...notice, number: 6, labels: [{ name: 'maintenance' }, { name: 'outage' }] },
          { ...notice, number: 7 },
        ];
      return { permission: path.includes('/editor/') ? 'write' : 'read' };
    },
    now,
    (message) => warnings.push(message),
  );
  assert.deepEqual(
    result.map((n) => n.type),
    ['maintenance', 'outage', 'outage'],
  );
  assert.deepEqual(
    warnings.map((msg) => msg.match(/#\d+/)[0]),
    ['#2', '#4', '#6'],
  );
});

test('closed maintenance outside the history period does not count as a skipped notice', async () => {
  const expired = { ...issue, state: 'closed', closed_at: '2026-09-22T13:08:05Z', body: '' };
  const warnings = [];
  const result = await loadNotices(
    async (path) => {
      if (path.includes('labels=maintenance')) return [expired];
      if (path.includes('labels=outage')) return [];
      return { permission: 'write' };
    },
    now,
    (message) => warnings.push(message),
  );
  assert.deepEqual(result, []);
  assert.deepEqual(warnings, []);
});
