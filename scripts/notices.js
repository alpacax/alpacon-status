import { writeFile } from 'node:fs/promises';
import { DAY, ids, parseNotice } from '../site/status.js';

export function parseIssue(issue, now) {
  const match = /^\s*<!--([\s\S]*?)-->/.exec(issue.body);
  if (!match) throw new Error('Missing initial maintenance comment');
  const fields = {};
  for (const line of match[1].split(/\r?\n/)) {
    const field = /^\s*(start|end|components):\s*(.*)$/.exec(line);
    if (!field) continue;
    if (field[1] in fields) throw new Error('Duplicate ' + field[1]);
    fields[field[1]] = field[2].trim();
  }
  const components = fields.components?.split(',').map((id) => id.trim());
  if (!components?.length) throw new Error('Missing components');
  for (const [index, id] of components.entries()) {
    if (!ids.includes(id)) throw new Error('Unknown component at position ' + (index + 1));
  }
  const notice = { ...fields, components, body_html: issue.body_html };
  const parsed = parseNotice(notice);
  if (!parsed) throw new Error('Expected a UTC start before end and a rendered issue body');
  if (parsed.end <= now - 91 * DAY) return null;
  if (issue.state === 'closed') {
    const closed = Date.parse(issue.closed_at);
    if (!(closed > parsed.start && closed > now - 91 * DAY)) return null;
    notice.end = new Date(Math.min(parsed.end, closed)).toISOString();
  }
  return notice;
}

export async function loadNotices(request, now, warn = console.warn) {
  const authors = new Map(),
    notices = new Map();
  for (let page = 1; ; page++) {
    const issues = await request(
      'issues?labels=maintenance&state=all&sort=created&direction=asc&per_page=100&page=' + page,
    );
    if (!Array.isArray(issues)) throw new Error('Expected a list of maintenance issues');
    for (const issue of issues) {
      const login = issue.user?.login;
      if (!login || issue.pull_request) continue;
      if (!authors.has(login)) {
        const allowed =
          login === 'eunyoung-agent[bot]' ||
          ['write', 'admin'].includes(
            (await request('collaborators/' + encodeURIComponent(login) + '/permission'))
              ?.permission,
          );
        authors.set(login, allowed);
      }
      if (!authors.get(login)) continue;
      try {
        const notice = parseIssue(issue, now);
        if (notice) notices.set(issue.number, notice);
      } catch (error) {
        warn('Skipping maintenance issue #' + issue.number + ': ' + error.message);
      }
    }
    if (issues.length < 100) break;
  }
  return [...notices.values()];
}

if (import.meta.main) {
  const notices = await loadNotices(async (path) => {
    const response = await fetch('https://api.github.com/repos/alpacax/alpacon-status/' + path, {
      headers: {
        Accept: 'application/vnd.github.full+json',
        Authorization: 'Bearer ' + process.env.GITHUB_TOKEN,
      },
      signal: AbortSignal.timeout(15000),
    });
    if (response.status === 404 && path.startsWith('collaborators/')) return null;
    if (!response.ok)
      throw new Error('Cannot read maintenance issues or permissions: HTTP ' + response.status);
    return response.json();
  }, Date.now());
  await writeFile('dist/notices.json', JSON.stringify(notices));
}
