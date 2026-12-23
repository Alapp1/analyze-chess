// The built web app (packages/web/dist), compressed, with the page told that it's the website.
import { existsSync } from 'node:fs';
import { join, normalize } from 'node:path';

const COMPRESSIBLE = /javascript|json|css|html|svg|wasm|text/;

/** `res`, gzipped if the browser takes it and it's worth it. */
export async function compressed(req: Request, res: Response): Promise<Response> {
  if (!/\bgzip\b/.test(req.headers.get('accept-encoding') ?? '') || !COMPRESSIBLE.test(res.headers.get('content-type') ?? '') || res.headers.has('content-encoding')) return res;
  const body = new Uint8Array(await res.arrayBuffer());
  const headers = new Headers(res.headers);
  headers.append('Vary', 'Accept-Encoding');
  if (body.length < 1024) return new Response(body, { status: res.status, headers });
  headers.set('Content-Encoding', 'gzip');
  return new Response(Bun.gzipSync(body), { status: res.status, headers });
}

export class WebApp {
  private files = new Map<string, Promise<{ plain: Uint8Array<ArrayBuffer>; gzip: Uint8Array<ArrayBuffer> | null; type: string } | null>>();
  readonly built: boolean;

  constructor(private dist: string) {
    this.built = existsSync(join(dist, 'index.html'));
  }

  private load(path: string) {
    let p = this.files.get(path);
    if (!p) {
      p = (async () => {
        const file = Bun.file(join(this.dist, path));
        if (!(await file.exists())) return null;
        let plain: Uint8Array<ArrayBuffer> = new Uint8Array(await file.arrayBuffer());
        if (path === '/index.html') plain = new TextEncoder().encode(new TextDecoder().decode(plain).replace('<head>', '<head>\n    <meta name="app-mode" content="website" />'));
        return { plain, gzip: COMPRESSIBLE.test(file.type) ? Bun.gzipSync(plain) : null, type: file.type };
      })();
      // Only files that exist are remembered, so made-up paths can't fill the memory.
      this.files.set(path, p);
      void p.then((f) => f ?? this.files.delete(path), () => this.files.delete(path));
    }
    return p;
  }

  async serve(req: Request): Promise<Response> {
    if (!this.built) return new Response('Web app not built. Run `bun run build`.', { status: 404 });
    let path: string;
    try {
      path = normalize(decodeURIComponent(new URL(req.url).pathname));
    } catch {
      return new Response('Bad address', { status: 400 });
    }
    const found = path !== '/' && !path.includes('\0') && !path.startsWith('..') ? await this.load(path) : null;
    // A missing file is an error; any other address is a page of the app.
    if (!found && /^\/(assets|engine)\//.test(path)) return new Response('Not found', { status: 404 });
    const file = found ?? (await this.load('/index.html'))!;
    const gzip = file.gzip && /\bgzip\b/.test(req.headers.get('accept-encoding') ?? '');
    const headers = new Headers({
      'Content-Type': file.type,
      // Built files and the engine have a hash or version in their names; the page itself is checked each time.
      'Cache-Control': found && /^\/(assets|engine)\//.test(path) ? 'public, max-age=31536000, immutable' : 'no-cache',
      Vary: 'Accept-Encoding',
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      'Referrer-Policy': 'strict-origin-when-cross-origin',
      ...(gzip && { 'Content-Encoding': 'gzip' }),
    });
    return new Response(gzip ? file.gzip : file.plain, { headers });
  }
}
