import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import path from 'node:path';
import type { Request, Response } from 'express';
import { getRequestHeaders, getStreamSession, isAllowedCdnUrl } from './tiktok.ts';

const HLS_BASE_DIR = '/tmp/live-viewer-hls';

interface HlsWorker {
  key: string;
  dir: string;
  proc: ChildProcess;
  lastAccess: number;
  ready: boolean;
  failed: boolean;
}

const hlsWorkers = new Map<string, HlsWorker>();

function cleanupHlsWorker(key: string): void {
  const worker = hlsWorkers.get(key);
  if (!worker) return;
  hlsWorkers.delete(key);
  try {
    worker.proc.kill('SIGTERM');
  } catch {
    // ignore
  }
  try {
    fs.rmSync(worker.dir, { recursive: true, force: true });
  } catch {
    // ignore
  }
}

setInterval(() => {
  const now = Date.now();
  for (const [key, worker] of hlsWorkers.entries()) {
    if (now - worker.lastAccess > 25_000 || worker.failed) {
      cleanupHlsWorker(key);
    }
  }
}, 10_000).unref();

export function cleanupAllStreamWorkers(): void {
  for (const key of hlsWorkers.keys()) {
    cleanupHlsWorker(key);
  }
}

function pipeValidatedUpstream(
  targetUrl: string,
  req: Request,
  res: Response,
  redirectsLeft = 5
): void {
  if (!isAllowedCdnUrl(targetUrl)) {
    if (!res.headersSent) {
      res.status(403).json({ error: 'Stream host is not in the permitted CDN allowlist.' });
    }
    return;
  }

  const parsed = new URL(targetUrl);
  const client = parsed.protocol === 'https:' ? https : http;
  const headers = getRequestHeaders();
  delete headers.Accept;

  const upstreamReq = client.request(
    parsed,
    {
      method: 'GET',
      headers,
      timeout: 12_000,
    },
    (upstreamRes) => {
      const code = upstreamRes.statusCode ?? 502;
      if ([301, 302, 303, 307, 308].includes(code) && upstreamRes.headers.location) {
        upstreamRes.resume();
        if (redirectsLeft <= 0) {
          if (!res.headersSent) res.status(502).json({ error: 'Too many CDN redirects.' });
          return;
        }
        const nextUrl = new URL(upstreamRes.headers.location, parsed).toString();
        pipeValidatedUpstream(nextUrl, req, res, redirectsLeft - 1);
        return;
      }

      if (code >= 400) {
        upstreamRes.resume();
        if (!res.headersSent) {
          res.status(code === 404 || code === 403 ? 410 : 502).json({
            error: code === 403 || code === 404 ? 'Stream URL expired or ended.' : `Upstream CDN error (${code}).`,
          });
        }
        return;
      }

      if (!res.headersSent) {
        res.status(200);
        res.setHeader('Content-Type', upstreamRes.headers['content-type'] || 'video/x-flv');
        res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('Access-Control-Allow-Origin', '*');
      }

      upstreamRes.pipe(res);
      upstreamRes.on('error', () => {
        if (!res.writableEnded) res.end();
      });
    }
  );

  upstreamReq.on('timeout', () => {
    upstreamReq.destroy(new Error('Upstream CDN timeout'));
  });

  upstreamReq.on('error', () => {
    if (!res.headersSent) {
      res.status(504).json({ error: 'Stream upstream connection failed.' });
    } else if (!res.writableEnded) {
      res.end();
    }
  });

  req.on('close', () => {
    upstreamReq.destroy();
  });

  upstreamReq.end();
}

export function handleFlvStream(req: Request, res: Response): void {
  const { streamId } = req.params;
  if (!/^[a-f0-9]{32}$/.test(streamId)) {
    res.status(400).json({ error: 'Invalid stream ID.' });
    return;
  }

  const session = getStreamSession(streamId);
  if (!session) {
    res.status(410).json({ error: 'Stream session expired. Refreshing room info is required.' });
    return;
  }

  const qParam = typeof req.query.q === 'string' ? req.query.q : session.defaultQuality;
  const source = session.sources.get(qParam) ?? session.sources.get(session.defaultQuality);
  if (!source) {
    res.status(404).json({ error: 'Requested stream quality is unavailable.' });
    return;
  }

  pipeValidatedUpstream(source.flvUrl, req, res);
}

async function ensureHlsWorker(streamId: string, quality: string, flvUrl: string): Promise<HlsWorker> {
  const key = `${streamId}_${quality}`;
  const existing = hlsWorkers.get(key);
  if (existing && !existing.failed) {
    existing.lastAccess = Date.now();
    return existing;
  }

  const dir = path.resolve(HLS_BASE_DIR, key);
  if (!dir.startsWith(HLS_BASE_DIR + path.sep)) {
    throw new Error('Invalid HLS path');
  }
  fs.mkdirSync(dir, { recursive: true });

  const playlistPath = path.join(dir, 'index.m3u8');
  const segmentPattern = path.join(dir, 'seg_%05d.ts');

  const proc = spawn(
    'ffmpeg',
    [
      '-loglevel',
      'error',
      '-user_agent',
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      '-headers',
      'Referer: https://www.tiktok.com/\r\n',
      '-i',
      flvUrl,
      '-map',
      '0:v:0',
      '-map',
      '0:a:0?',
      '-sn',
      '-dn',
      '-c',
      'copy',
      '-f',
      'hls',
      '-hls_time',
      '2',
      '-hls_list_size',
      '6',
      '-hls_flags',
      'delete_segments+append_list+omit_endlist',
      '-hls_segment_filename',
      segmentPattern,
      playlistPath,
    ],
    { stdio: 'ignore' }
  );

  const worker: HlsWorker = {
    key,
    dir,
    proc,
    lastAccess: Date.now(),
    ready: false,
    failed: false,
  };
  hlsWorkers.set(key, worker);

  proc.on('exit', () => {
    worker.failed = true;
  });

  // Wait up to 8s for initial playlist + first segment
  const deadline = Date.now() + 8000;
  while (Date.now() < deadline && !worker.failed) {
    if (fs.existsSync(playlistPath)) {
      const content = fs.readFileSync(playlistPath, 'utf8');
      if (content.includes('.ts')) {
        worker.ready = true;
        return worker;
      }
    }
    await new Promise((r) => setTimeout(r, 200));
  }

  if (!worker.ready) {
    cleanupHlsWorker(key);
    throw new Error('HLS remux did not initialize in time.');
  }
  return worker;
}

export async function handleHlsPlaylist(req: Request, res: Response): Promise<void> {
  const { streamId } = req.params;
  if (!/^[a-f0-9]{32}$/.test(streamId)) {
    res.status(400).json({ error: 'Invalid stream ID.' });
    return;
  }

  const session = getStreamSession(streamId);
  if (!session) {
    res.status(410).json({ error: 'Stream session expired.' });
    return;
  }

  const qParam = typeof req.query.q === 'string' && /^[a-zA-Z0-9_]+$/.test(req.query.q)
    ? req.query.q
    : session.defaultQuality;
  const source = session.sources.get(qParam) ?? session.sources.get(session.defaultQuality);
  if (!source) {
    res.status(404).json({ error: 'Stream quality unavailable.' });
    return;
  }

  try {
    const worker = await ensureHlsWorker(streamId, qParam, source.flvUrl);
    worker.lastAccess = Date.now();
    const playlistPath = path.join(worker.dir, 'index.m3u8');
    const raw = fs.readFileSync(playlistPath, 'utf8');
    // Rewrite segment filenames to include quality query so worker key matches
    const rewritten = raw.replace(/^(seg_\d+\.ts)$/gm, `$1?q=${encodeURIComponent(qParam)}`);
    res.status(200);
    res.setHeader('Content-Type', 'application/vnd.apple.mpegurl');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.send(rewritten);
  } catch {
    res.status(502).json({ error: 'Failed to prepare HLS stream.' });
  }
}

export function handleHlsSegment(req: Request, res: Response): void {
  const { streamId, segment } = req.params;
  if (!/^[a-f0-9]{32}$/.test(streamId) || !/^seg_\d{5}\.ts$/.test(segment)) {
    res.status(400).json({ error: 'Invalid segment request.' });
    return;
  }

  const session = getStreamSession(streamId);
  if (!session) {
    res.status(410).json({ error: 'Stream session expired.' });
    return;
  }

  const qParam = typeof req.query.q === 'string' && /^[a-zA-Z0-9_]+$/.test(req.query.q)
    ? req.query.q
    : session.defaultQuality;
  const key = `${streamId}_${qParam}`;
  const worker = hlsWorkers.get(key);
  if (!worker) {
    res.status(404).json({ error: 'HLS worker not active.' });
    return;
  }

  worker.lastAccess = Date.now();
  const segPath = path.resolve(worker.dir, segment);
  if (!segPath.startsWith(worker.dir + path.sep) || !fs.existsSync(segPath)) {
    res.status(404).json({ error: 'Segment unavailable.' });
    return;
  }

  res.status(200);
  res.setHeader('Content-Type', 'video/mp2t');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Access-Control-Allow-Origin', '*');
  fs.createReadStream(segPath).pipe(res);
}
