import { cp, readFile, writeFile } from 'node:fs/promises';

const url = new URL(process.argv[2]);
if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash)
  throw new Error('Expected a public HTTPS status URL');
const html = await readFile('site/index.html', 'utf8');
await cp('site', 'dist', { recursive: true });
await writeFile(
  'dist/index.html',
  html.replace('STATUS_ORIGIN', () => url.origin).replace('STATUS_URL', () => url.href),
);
await writeFile('dist/notices.json', '[]');
await writeFile('dist/CNAME', 'status.alpacax.com\n');
await writeFile('dist/.nojekyll', '');
