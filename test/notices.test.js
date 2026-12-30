import assert from 'node:assert/strict';
import test from 'node:test';
import { loadNotices, parseIssue } from '../scripts/notices.js';

const now = Date.parse('2027-01-05T10:00:00Z');
const issue = {
  number: 1,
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
    async (path) => (path.startsWith('issues') ? [bad, issue] : { permission: 'write' }),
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
  const result = await loadNotices(async (path) => {
    if (path.startsWith('issues')) return pages.shift();
    return { permission: path.split('/')[1] };
  }, now);
  assert.equal(result.length, 3);
});
test('closed windows retain history, excluding canceled and expired time', () => {
  const closed = { ...issue, state: 'closed', closed_at: new Date(now).toISOString() };
  assert.equal(parseIssue(closed, now).end, closed.closed_at);
  assert.equal(parseIssue({ ...closed, closed_at: '2027-01-05T08:00:00Z' }, now), null);
  assert.equal(parseIssue(closed, Date.parse('2027-05-01')), null);
});
