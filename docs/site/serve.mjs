import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname } from 'node:path';
import { pathToFileURL } from 'node:url';

const types = {
  '.html': 'text/html',
  '.css': 'text/css',
  '.js': 'text/javascript',
  '.mp4': 'video/mp4',
  '.vtt': 'text/vtt',
  '.png': 'image/png',
};
export function serve(port = 0) {
  const server = createServer(async (req, res) => {
    try {
      const pathname = new URL(req.url, 'http://localhost').pathname;
      const file = pathname.match(/^\/playwright-smart-vision\/([\w.-]*)$/)?.[1] ?? null;
      if (file === null || file.startsWith('.')) throw Error();
      const name = file || 'index.html';
      const bytes = await readFile('dist/' + name);
      res
        .writeHead(200, { 'Content-Type': types[extname(name)], 'Cache-Control': 'no-store' })
        .end(bytes);
    } catch {
      res.writeHead(404).end();
    }
  });
  return server.listen(port, '127.0.0.1');
}
if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const server = serve(Number(process.env.PORT || 4190));
  server.on('listening', () =>
    console.log('http://127.0.0.1:' + server.address().port + '/playwright-smart-vision/'),
  );
}
