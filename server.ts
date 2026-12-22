import express from 'express';
import dns from 'node:dns/promises';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';

const FETCH_TIMEOUT_MS = 10_000;
const MAX_JSON_BYTES = 5 * 1024 * 1024;
const MAX_SUBTITLE_BYTES = 2 * 1024 * 1024;

function isPrivateIp(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const parts = ip.split('.').map(Number);
    if (parts[0] === 10) return true;
    if (parts[0] === 127) return true;
    if (parts[0] === 0) return true;
    if (parts[0] === 169 && parts[1] === 254) return true;
    if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
    if (parts[0] === 192 && parts[1] === 168) return true;
    if (parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127) return true;
    return false;
  }
  if (net.isIPv6(ip)) {
    const normalized = ip.toLowerCase();
    if (normalized === '::1' || normalized === '::') return true;
    if (normalized.startsWith('fc') || normalized.startsWith('fd')) return true;
    if (normalized.startsWith('fe80:')) return true;
    if (normalized.startsWith('::ffff:')) {
      return isPrivateIp(normalized.slice(7));
    }
    return false;
  }
  return true;
}

async function validateExternalUrl(raw: string): Promise<URL> {
  if (!raw || typeof raw !== 'string') {
    throw new Error('Missing URL.');
  }
  const normalized = raw.trim().replace(/^stremio:\/\//i, 'https://');
  let parsed: URL;
  try {
    parsed = new URL(normalized);
  } catch {
    throw new Error('Invalid URL format.');
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('Only HTTP and HTTPS URLs are allowed.');
  }
  const host = parsed.hostname.toLowerCase();
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    throw new Error('Local network addresses are blocked by the web preview proxy.');
  }
  if (net.isIP(host)) {
    if (isPrivateIp(host)) {
      throw new Error('Private IP addresses are blocked by the web preview proxy.');
    }
  } else {
    try {
      const addresses = await dns.lookup(host, { all: true });
      for (const entry of addresses) {
        if (isPrivateIp(entry.address)) {
          throw new Error('Host resolves to a private network address.');
        }
      }
    } catch (err) {
      if (err instanceof Error && err.message.includes('private')) {
        throw err;
      }
      throw new Error(`Could not resolve host "${host}".`);
    }
  }
  return parsed;
}

const MAX_REDIRECTS = 5;

async function fetchWithValidatedRedirects(
  initialUrl: URL,
  headers: Record<string, string>,
  signal: AbortSignal
): Promise<Response> {
  let currentUrl = initialUrl;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    const response = await fetch(currentUrl.toString(), {
      method: 'GET',
      headers,
      signal,
      redirect: 'manual',
    });
    const isRedirect =
      response.status === 301 ||
      response.status === 302 ||
      response.status === 303 ||
      response.status === 307 ||
      response.status === 308;
    if (!isRedirect) {
      return response;
    }
    const location = response.headers.get('location');
    if (!location) {
      return response;
    }
    const nextRaw = new URL(location, currentUrl).toString();
    currentUrl = await validateExternalUrl(nextRaw);
  }
  throw new Error('Too many redirects while fetching external resource.');
}

function srtToVtt(raw: string): string {
  const cleaned = raw.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  if (cleaned.trimStart().startsWith('WEBVTT')) {
    return cleaned;
  }
  const converted = cleaned.replace(
    /(\d{2}:\d{2}:\d{2}),(\d{3})\s*-->\s*(\d{2}:\d{2}:\d{2}),(\d{3})/g,
    '$1.$2 --> $3.$4'
  );
  return `WEBVTT\n\n${converted}`;
}

async function readLimitedText(response: Response, limitBytes: number): Promise<string> {
  const reader = response.body?.getReader();
  if (!reader) return '';
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      total += value.byteLength;
      if (total > limitBytes) {
        reader.cancel().catch(() => {});
        throw new Error('Response exceeded maximum allowed size.');
      }
      chunks.push(value);
    }
  }
  const combined = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder('utf-8').decode(combined);
}

async function handleJsonProxy(
  req: express.Request,
  res: express.Response,
  invalidJsonMessage: string,
  userAgent: string
): Promise<void> {
  const rawUrl = req.body?.url;
  let targetUrl: URL;
  try {
    targetUrl = await validateExternalUrl(rawUrl);
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Invalid URL.',
    });
    return;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

  try {
    const upstream = await fetchWithValidatedRedirects(
      targetUrl,
      {
        Accept: 'application/json',
        'User-Agent': userAgent,
      },
      controller.signal
    );

    if (!upstream.ok) {
      res.status(upstream.status === 404 ? 404 : 502).json({
        error: `Remote server returned HTTP ${upstream.status} ${upstream.statusText || ''}`.trim(),
      });
      return;
    }

    const text = await readLimitedText(upstream, MAX_JSON_BYTES);
    let data: unknown;
    try {
      data = JSON.parse(text);
    } catch {
      res.status(502).json({ error: invalidJsonMessage });
      return;
    }

    res.setHeader('Cache-Control', 'no-store');
    res.json(data);
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      res.status(504).json({ error: 'Request timed out after 10 seconds.' });
      return;
    }
    res.status(502).json({
      error: err instanceof Error ? err.message : 'Unable to reach remote server.',
    });
  } finally {
    clearTimeout(timer);
  }
}

async function startServer() {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '256kb' }));

  // Privacy-first Stremio addon JSON proxy:
  // Uses POST body so private manifest URLs (containing debrid/API keys) never appear in query strings or access logs.
  app.post('/api/stremio/proxy', async (req, res) => {
    await handleJsonProxy(
      req,
      res,
      'Addon did not return valid JSON. Make sure the link ends with /manifest.json.',
      'TubeStream-StremioPreview/1.0'
    );
  });

  // Fetches an external subtitle file (.srt or .vtt) and serves clean WebVTT for the HTML5 player.
  app.post('/api/stremio/subtitle', async (req, res) => {
    const rawUrl = req.body?.url;
    let targetUrl: URL;
    try {
      targetUrl = await validateExternalUrl(rawUrl);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Invalid subtitle URL.',
      });
      return;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

    try {
      const upstream = await fetchWithValidatedRedirects(
        targetUrl,
        { 'User-Agent': 'TubeStream-StremioPreview/1.0' },
        controller.signal
      );

      if (!upstream.ok) {
        res.status(502).json({ error: `Subtitle server returned HTTP ${upstream.status}.` });
        return;
      }

      const rawText = await readLimitedText(upstream, MAX_SUBTITLE_BYTES);
      const vtt = srtToVtt(rawText);
      res.setHeader('Content-Type', 'text/vtt; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      res.send(vtt);
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        res.status(504).json({ error: 'Subtitle download timed out.' });
        return;
      }
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Could not fetch subtitle track.',
      });
    } finally {
      clearTimeout(timer);
    }
  });

  const httpServer = http.createServer(app);

  if (!isProduction) {
    const fs = await import('node:fs/promises');
    const { createServer: createViteServer } = await import('vite');

    // HMR is disabled in this environment; Vite 8's CSS transforms still import style helpers
    // from /@vite/client, so serve a WebSocket-free shim providing the exact 5 exports.
    app.get('/@vite/client', (_req, res) => {
      res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      res.send(`
const sheets = new Map();

export function updateStyle(id, content) {
  let style = sheets.get(id);
  if (!style) {
    style = document.createElement('style');
    style.setAttribute('type', 'text/css');
    style.setAttribute('data-vite-dev-id', id);
    document.head.appendChild(style);
    sheets.set(id, style);
  }
  style.textContent = content;
}

export function removeStyle(id) {
  const style = sheets.get(id);
  if (style) {
    style.remove();
    sheets.delete(id);
  }
}

export function createHotContext() {
  return {
    data: {},
    accept() {},
    acceptExports() {},
    dispose() {},
    prune() {},
    invalidate() {},
    decline() {},
    on() {},
    off() {},
    send() {},
  };
}

export function injectQuery(url, queryToInject) {
  if (!url || !queryToInject) return url;
  const sep = url.includes('?') ? '&' : '?';
  return url + sep + queryToInject;
}

export class ErrorOverlay extends HTMLElement {}
`);
    });

    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
      },
      appType: 'custom',
    });

    app.use(vite.middlewares);

    app.use('*', async (req, res, next) => {
      if (req.originalUrl.startsWith('/api/')) {
        next();
        return;
      }
      try {
        const indexPath = path.resolve(__dirname, 'index.html');
        const template = await fs.readFile(indexPath, 'utf-8');
        let html = await vite.transformIndexHtml(req.originalUrl, template);
        html = html.replace(/<script\s+type="module"\s+src="\/@vite\/client"><\/script>/g, '');
        res.status(200).set({ 'Content-Type': 'text/html' }).end(html);
      } catch (e) {
        vite.ssrFixStacktrace(e as Error);
        next(e);
      }
    });
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`TubeStream server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
