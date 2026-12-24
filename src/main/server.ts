import http from 'http';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import type { AddressInfo } from 'net';
import os from 'os';
import type { MobileStatus, SettingsPayload, TodayFile, VoiceNote } from '../shared/types';
import { mobilePath } from './paths';
import { getToday, hasItem, toggleItem } from './actions';

/**
 * Phone access: a small HTTP server that serves the page in src/mobile to a
 * phone on the same network, and answers it from the same files the card uses.
 *
 * It is off unless settings.json says otherwise, and it listens on the local
 * network, so it is locked down in three ways:
 *
 *   token   a random string kept in data/mobile.json. The page is opened once
 *           as ?k=<token>, which sets an HttpOnly cookie; every request after
 *           that carries the cookie, or an Authorization: Bearer header.
 *   host    requests whose Host is a name rather than an IP are refused. This
 *           is what stops a web page in your phone's browser from pointing a
 *           domain at 192.168.x.x and reading the widget through it.
 *   writes  the only thing that can be changed is whether a row that already
 *           exists in today's file is ticked.
 */

const COOKIE = 'gpsw';
/** A month: long enough that a home-screen shortcut keeps working. */
const COOKIE_MAX_AGE = 60 * 60 * 24 * 30;
const MAX_BODY_BYTES = 64 * 1024;

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon'
};

export interface ServerOptions {
  port: number;
  /** Where the built phone page lives (dist/mobile). */
  staticDir: string;
  /** Today's date key, read per request so a midnight rollover is picked up. */
  getDate: () => string;
  /** The live settings, for the title and colours the page paints with. */
  getConfig: () => SettingsPayload;
  /** A tick from a phone, so the card and other phones hear about it too. */
  onChanged?: (file: TodayFile) => void;
  /**
   * Something dictated on a phone. The text is handed over as it was said; the
   * main process splits it into tasks and keeps it for review on the card.
   * Throwing here refuses it, and the phone keeps it to try again.
   */
  onVoice?: (text: string) => VoiceNote;
  /** Called when the server starts listening, or fails to. */
  onStatus?: (status: ServerStatus) => void;
}

export type ServerStatus = MobileStatus;

let server: http.Server | null = null;
let listeningPort: number | null = null;
let lastError: string | null = null;
const streams = new Set<http.ServerResponse>();

/**
 * The token, generated on first use. It lives in its own file rather than in
 * settings.json, which gets opened, screenshotted and pasted into chats.
 */
export function mobileToken(): string {
  const file = mobilePath();
  try {
    if (fs.existsSync(file)) {
      const raw = JSON.parse(fs.readFileSync(file, 'utf8')) as { token?: unknown };
      if (typeof raw.token === 'string' && raw.token.length >= 32) return raw.token;
    }
  } catch {
    // A corrupt file is replaced below rather than left to break phone access.
  }
  const token = crypto.randomBytes(24).toString('base64url');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify({ version: 1, token }, null, 2)}\n`, 'utf8');
  return token;
}

/** Forget the current token, which locks out every phone until the link is reopened. */
export function resetMobileToken(): string {
  try {
    if (fs.existsSync(mobilePath())) fs.rmSync(mobilePath());
  } catch (err) {
    console.error('[server] could not clear the token:', err);
  }
  return mobileToken();
}

/** The LAN address of this machine, which is what the phone has to dial. */
function lanAddress(): string | null {
  const nets = os.networkInterfaces();
  const candidates: string[] = [];
  for (const list of Object.values(nets)) {
    for (const net of list ?? []) {
      if (net.family !== 'IPv4' || net.internal) continue;
      candidates.push(net.address);
    }
  }
  // A home network address first: a VPN or virtual adapter can sit in front of
  // the real one, and its address is no use to the phone.
  return (
    candidates.find((a) => a.startsWith('192.168.')) ??
    candidates.find((a) => a.startsWith('10.')) ??
    candidates[0] ??
    null
  );
}

export function serverStatus(): ServerStatus {
  if (!server || listeningPort === null) {
    return { running: false, port: null, url: null, error: lastError };
  }
  const host = lanAddress();
  return {
    running: true,
    port: listeningPort,
    url: host ? `http://${host}:${listeningPort}/?k=${mobileToken()}` : null,
    error: host ? null : 'This PC has no network address — connect it to Wi-Fi'
  };
}

/** Host must be an IP literal or localhost; a domain name is refused. */
function hostAllowed(host: string | undefined): boolean {
  if (!host) return false;
  // Strip the port, and the brackets an IPv6 literal comes wrapped in.
  const name = host.replace(/:\d+$/, '').replace(/^\[|\]$/g, '').toLowerCase();
  if (name === 'localhost') return true;
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(name)) return true;
  return /^[0-9a-f:]+$/.test(name) && name.includes(':');
}

function cookieToken(header: string | undefined): string | null {
  if (!header) return null;
  for (const part of header.split(';')) {
    const [name, ...rest] = part.trim().split('=');
    if (name === COOKIE) return rest.join('=');
  }
  return null;
}

/** Constant-time compare, so a wrong token tells you nothing by how long it took. */
function sameToken(given: string | null): boolean {
  if (!given) return false;
  const want = Buffer.from(mobileToken());
  const got = Buffer.from(given);
  return want.length === got.length && crypto.timingSafeEqual(want, got);
}

function presentedToken(req: http.IncomingMessage, query: URLSearchParams): string | null {
  const auth = req.headers.authorization;
  if (auth?.startsWith('Bearer ')) return auth.slice(7).trim();
  const fromQuery = query.get('k');
  if (fromQuery) return fromQuery;
  return cookieToken(req.headers.cookie);
}

function send(res: http.ServerResponse, status: number, body: string, type: string): void {
  res.writeHead(status, {
    'Content-Type': type,
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer'
  });
  res.end(body);
}

const sendJson = (res: http.ServerResponse, status: number, value: unknown) =>
  send(res, status, JSON.stringify(value), 'application/json; charset=utf-8');

function readBody(req: http.IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new Error('body too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

/** The page, with the token turned into a cookie so a reopen needs no link. */
function servePage(
  res: http.ServerResponse,
  staticDir: string,
  setCookie: boolean
): void {
  const file = path.join(staticDir, 'index.html');
  if (!fs.existsSync(file)) {
    send(
      res,
      500,
      'The phone page has not been built. Run: npm run build:mobile',
      'text/plain; charset=utf-8'
    );
    return;
  }
  const html = fs.readFileSync(file);
  const headers: Record<string, string | string[]> = {
    'Content-Type': MIME['.html'],
    'Content-Length': String(html.length),
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'Content-Security-Policy':
      "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'none'"
  };
  if (setCookie) {
    headers['Set-Cookie'] = `${COOKIE}=${mobileToken()}; Path=/; Max-Age=${COOKIE_MAX_AGE}; HttpOnly; SameSite=Lax`;
  }
  res.writeHead(200, headers);
  res.end(html);
}

/** A built asset, refusing anything that tries to climb out of dist/mobile. */
function serveAsset(res: http.ServerResponse, staticDir: string, pathname: string): void {
  const target = path.resolve(staticDir, `.${pathname}`);
  const root = path.resolve(staticDir);
  if (target !== root && !target.startsWith(root + path.sep)) {
    send(res, 403, 'No', 'text/plain; charset=utf-8');
    return;
  }
  if (!fs.existsSync(target) || !fs.statSync(target).isFile()) {
    send(res, 404, 'Not found', 'text/plain; charset=utf-8');
    return;
  }
  const body = fs.readFileSync(target);
  res.writeHead(200, {
    'Content-Type': MIME[path.extname(target).toLowerCase()] ?? 'application/octet-stream',
    'Content-Length': String(body.length),
    // Vite fingerprints asset names, so they can be cached hard.
    'Cache-Control': pathname.startsWith('/assets/') ? 'public, max-age=604800' : 'no-store',
    'X-Content-Type-Options': 'nosniff'
  });
  res.end(body);
}

/** Push today's list to every phone with the page open. */
export function broadcastToday(file: TodayFile): void {
  if (!streams.size) return;
  const payload = `event: today\ndata: ${JSON.stringify(file)}\n\n`;
  for (const res of streams) {
    try {
      res.write(payload);
    } catch {
      streams.delete(res);
    }
  }
}

async function handle(req: http.IncomingMessage, res: http.ServerResponse, opts: ServerOptions) {
  if (!hostAllowed(req.headers.host)) {
    send(res, 403, 'Open the widget by its IP address.', 'text/plain; charset=utf-8');
    return;
  }

  const url = new URL(req.url ?? '/', 'http://widget.local');
  const { pathname, searchParams } = url;
  const authorised = sameToken(presentedToken(req, searchParams));

  if (pathname === '/' || pathname === '/index.html') {
    if (!authorised) {
      send(
        res,
        401,
        'Open the link from the widget: Settings → Phone access.',
        'text/plain; charset=utf-8'
      );
      return;
    }
    servePage(res, opts.staticDir, Boolean(searchParams.get('k')));
    return;
  }

  if (!pathname.startsWith('/api/')) {
    // The manifest and icons are fetched by the browser without the cookie in
    // some cases, so they are not behind the token; they hold nothing private.
    serveAsset(res, opts.staticDir, pathname);
    return;
  }

  if (!authorised) {
    sendJson(res, 401, { error: 'unauthorised' });
    return;
  }

  const date = opts.getDate();

  if (req.method === 'GET' && pathname === '/api/today') {
    sendJson(res, 200, getToday(date));
    return;
  }

  if (req.method === 'GET' && pathname === '/api/config') {
    const { settings } = opts.getConfig();
    sendJson(res, 200, {
      title: settings.title,
      theme: settings.theme,
      date,
      // So the phone hides the dictation box rather than offering something
      // the PC would only refuse.
      voice: Boolean(opts.onVoice) && settings.voice.enabled,
      maxCharacters: settings.voice.maxCharacters
    });
    return;
  }

  if (req.method === 'GET' && pathname === '/api/events') {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-store',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no'
    });
    // A first comment so the phone knows the stream is live, and a heartbeat
    // so a sleeping phone's dead socket is noticed rather than held open.
    res.write(': open\n\n');
    const beat = setInterval(() => {
      try {
        res.write(': beat\n\n');
      } catch {
        clearInterval(beat);
      }
    }, 25_000);
    streams.add(res);
    req.on('close', () => {
      clearInterval(beat);
      streams.delete(res);
    });
    return;
  }

  /**
   * Something dictated on a phone, as JSON: { text }. The phone keeps it until
   * this answers, so a refusal here is safe — it will be offered again.
   */
  if (req.method === 'POST' && pathname === '/api/note') {
    if (!opts.onVoice || !opts.getConfig().settings.voice.enabled) {
      sendJson(res, 503, { error: 'Voice notes are off on the PC' });
      return;
    }
    let body: unknown;
    try {
      body = JSON.parse(await readBody(req));
    } catch {
      sendJson(res, 400, { error: 'bad request' });
      return;
    }
    const { text } = (body ?? {}) as { text?: unknown };
    if (typeof text !== 'string' || !text.trim()) {
      sendJson(res, 400, { error: 'text required' });
      return;
    }
    try {
      sendJson(res, 200, { id: opts.onVoice(text).id });
    } catch (err) {
      // Too long, or empty once trimmed: say so, and do not keep it.
      sendJson(res, 400, {
        error: err instanceof Error ? err.message : 'That note was refused'
      });
    }
    return;
  }

  if (req.method === 'POST' && pathname === '/api/toggle') {
    let body: unknown;
    try {
      body = JSON.parse(await readBody(req));
    } catch {
      sendJson(res, 400, { error: 'bad request' });
      return;
    }
    const { id, done } = (body ?? {}) as { id?: unknown; done?: unknown };
    if (typeof id !== 'string' || typeof done !== 'boolean') {
      sendJson(res, 400, { error: 'id and done required' });
      return;
    }
    if (!hasItem(date, id)) {
      sendJson(res, 404, { error: 'no such task today' });
      return;
    }
    const file = toggleItem(date, id, done);
    // The card and any other phone hear about it through main.ts's push.
    opts.onChanged?.(file);
    sendJson(res, 200, file);
    return;
  }

  sendJson(res, 404, { error: 'not found' });
}

export function startServer(opts: ServerOptions): ServerStatus {
  stopServer();
  lastError = null;
  const instance = http.createServer((req, res) => {
    void handle(req, res, opts).catch((err) => {
      console.error('[server]', err);
      if (!res.headersSent) sendJson(res, 500, { error: 'server error' });
      else res.end();
    });
  });

  instance.on('error', (err: NodeJS.ErrnoException) => {
    lastError =
      err.code === 'EADDRINUSE'
        ? `Port ${opts.port} is already in use — pick another one`
        : `Phone access could not start: ${err.message}`;
    console.error('[server]', err);
    server = null;
    listeningPort = null;
    opts.onStatus?.(serverStatus());
  });

  instance.listen(opts.port, '0.0.0.0', () => {
    listeningPort = (instance.address() as AddressInfo).port;
    server = instance;
    console.log(`[server] phone access on ${serverStatus().url ?? `port ${listeningPort}`}`);
    opts.onStatus?.(serverStatus());
  });

  server = instance;
  return serverStatus();
}

export function stopServer(): void {
  for (const res of streams) {
    try {
      res.end();
    } catch {
      // Already gone.
    }
  }
  streams.clear();
  if (!server) return;
  server.close();
  server = null;
  listeningPort = null;
}
