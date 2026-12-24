import { readFile } from 'node:fs/promises';
import { join, extname } from 'node:path';
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.webp': 'image/webp', '.mp3': 'audio/mpeg', '.json': 'application/json', '.svg': 'image/svg+xml' };
/** serve a directory on a virtual origin through Playwright routing (no sockets) */
export async function serveDir(context, dir, origin = 'http://cbs.test') {
  const misses = [];
  await context.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) { misses.push('EXTERNAL ' + url.href); return route.abort(); }
    let p = decodeURIComponent(url.pathname);
    if (p.endsWith('/')) p += 'index.html';
    try {
      const body = await readFile(join(dir, p));
      await route.fulfill({ status: 200, body, headers: { 'content-type': TYPES[extname(p)] ?? 'application/octet-stream' } });
    } catch {
      misses.push('404 ' + p);
      await route.fulfill({ status: 404, body: 'not found' });
    }
  });
  return misses;
}
