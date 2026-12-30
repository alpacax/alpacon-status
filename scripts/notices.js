import { appendFile, writeFile } from 'node:fs/promises';
import { DAY, ids, parseNotice } from '../site/status.js';

export function parseIssue(issue, now, type = 'maintenance') {
  const outage = type === 'outage';
  if (outage && issue.state !== 'open') return null;
  const match = /^\s*<!--([\s\S]*?)-->/.exec(issue.body);
  if (!match) throw new Error('Missing initial notice comment');
  const fields = {};
  for (const line of match[1].split(/\r?\n/)) {
    const field = /^\s*(start|end|components):\s*(.*)$/.exec(line);
    if (!field) continue;
    if (field[1] in fields) throw new Error('Duplicate ' + field[1]);
    fields[field[1]] = field[2].trim();
  }
  const components = fields.components ? fields.components.split(',').map((id) => id.trim()) : [];
  if (!outage && !components.length) throw new Error('Missing components');
  for (const [index, id] of components.entries()) {
    if (!ids.includes(id)) throw new Error('Unknown component at position ' + (index + 1));
  }
  const notice = { type, start: fields.start, components, body_html: issue.body_html };
  if (outage) {
    notice.title = issue.title;
    if (!parseNotice(notice))
      throw new Error('Expected a UTC start, title and rendered issue body');
    return notice;
  }
  notice.end = fields.end;
  notice.created_at = issue.created_at;
  const parsed = parseNotice(notice);
  if (!parsed)
    throw new Error('Expected a UTC start before end, creation time and rendered issue body');
  if (parsed.end <= now - 91 * DAY) return null;
  if (issue.state === 'closed') {
    const closed = Date.parse(issue.closed_at);
    if (!(closed > parsed.start && closed > now - 91 * DAY)) return null;
    notice.end = new Date(Math.min(parsed.end, closed)).toISOString();
  }
  return notice;
}

async function* issues(request, type) {
  const state = type === 'outage' ? 'open' : 'all';
  for (let page = 1; ; page++) {
    const batch = await request(
      'issues?labels=' +
        type +
        '&state=' +
        state +
        '&sort=created&direction=asc&per_page=100&page=' +
        page,
    );
    if (!Array.isArray(batch)) throw new Error('Expected a list of issues');
    yield* batch;
    if (batch.length < 100) break;
  }
}

export async function loadNotices(request, now, warn = console.warn) {
  const authors = new Map(),
    notices = new Map();
  for (const type of ['maintenance', 'outage']) {
    for await (const issue of issues(request, type)) {
      if (issue.pull_request || (type === 'outage' && issue.state !== 'open')) continue;
      if (issue.state === 'closed' && Date.parse(issue.closed_at) <= now - 91 * DAY) continue;
      const login = issue.user?.login;
      if (login && !authors.has(login)) {
        const allowed =
          login === 'eunyoung-agent[bot]' ||
          ['write', 'admin'].includes(
            (await request('collaborators/' + encodeURIComponent(login) + '/permission'))
              ?.permission,
          );
        authors.set(login, allowed);
      }
      try {
        if (!authors.get(login)) throw new Error('Author lacks write permission');
        if (
          issue.labels?.some(
            (label) => label.name === (type === 'outage' ? 'maintenance' : 'outage'),
          )
        )
          throw new Error('Use only one notice label');
        const notice = parseIssue(issue, now, type);
        if (notice) notices.set(issue.number, notice);
      } catch (error) {
        warn('Skipping ' + type + ' issue #' + issue.number + ': ' + error.message);
      }
    }
  }
  return [...notices.values()];
}

async function request(path) {
  const response = await fetch('https://api.github.com/repos/alpacax/alpacon-status/' + path, {
    headers: {
      Accept: 'application/vnd.github.full+json',
      Authorization: 'Bearer ' + process.env.GITHUB_TOKEN,
    },
    signal: AbortSignal.timeout(15000),
  });
  if (response.status === 404 && path.startsWith('collaborators/')) return null;
  if (!response.ok) throw new Error('Cannot read issues or permissions: HTTP ' + response.status);
  return response.json();
}

if (import.meta.main) {
  let skipped = 0;
  const notices = await loadNotices(request, Date.now(), (message) => {
    skipped++;
    console.warn(message);
  });
  await writeFile('dist/notices.json', JSON.stringify(notices));
  if (process.env.GITHUB_OUTPUT)
    await appendFile(process.env.GITHUB_OUTPUT, 'skipped=' + skipped + '\n');
}
