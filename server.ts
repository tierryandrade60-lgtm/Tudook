import 'dotenv/config';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  fetchUserProfileDetails,
  lookupLiveRoom,
  sanitizeUsername,
  searchProfileSuggestions,
} from './server/tiktok.ts';
import { cleanupAllLiveHubs, handleLiveEventsSse } from './server/liveEvents.ts';
import {
  cleanupAllStreamWorkers,
  handleFlvStream,
  handleHlsPlaylist,
  handleHlsSegment,
} from './server/streamProxy.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';

// Lightweight per-IP sliding-window rate limiter for room lookups
const rateBuckets = new Map<string, number[]>();

function isRateLimited(ip: string): boolean {
  const now = Date.now();
  const windowMs = 60_000;
  const maxRequests = 40;
  const timestamps = (rateBuckets.get(ip) ?? []).filter((t) => now - t < windowMs);
  if (timestamps.length >= maxRequests) {
    rateBuckets.set(ip, timestamps);
    return true;
  }
  timestamps.push(now);
  rateBuckets.set(ip, timestamps);
  return false;
}

async function startServer(): Promise<void> {
  const app = express();
  app.set('trust proxy', true);

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  app.get('/api/profiles/suggest', async (req, res) => {
    const clientIp = req.ip || 'unknown';
    if (isRateLimited(clientIp)) {
      res.status(429).json({ suggestions: [] });
      return;
    }
    const q = typeof req.query.q === 'string' ? req.query.q : '';
    const suggestions = await searchProfileSuggestions(q);
    res.setHeader('Cache-Control', 'no-store');
    res.json({ suggestions });
  });

  app.get('/api/profiles/:username', async (req, res) => {
    const clientIp = req.ip || 'unknown';
    if (isRateLimited(clientIp)) {
      res.status(429).json({ error: 'Muitas solicitações. Aguarde um instante.' });
      return;
    }
    const username = sanitizeUsername(req.params.username);
    if (!username) {
      res.status(400).json({ error: 'Nome de usuário inválido.' });
      return;
    }
    const profile = await fetchUserProfileDetails(username);
    res.setHeader('Cache-Control', 'no-store');
    if (!profile) {
      res.status(404).json({ error: 'Perfil público não encontrado ou indisponível.' });
      return;
    }
    res.json(profile);
  });

  app.get('/api/live/:username/events', handleLiveEventsSse);

  app.get('/api/live/:username', async (req, res) => {
    const clientIp = req.ip || 'unknown';
    if (isRateLimited(clientIp)) {
      res.status(429).json({
        status: 'rate_limited',
        username: req.params.username,
        message: 'Muitas solicitações. Aguarde um instante antes de buscar novamente.',
        checkedAt: Date.now(),
      });
      return;
    }

    const bypassCache = req.query.refresh === '1';
    const result = await lookupLiveRoom(req.params.username, bypassCache);
    const httpStatus =
      result.status === 'invalid_username'
        ? 400
        : result.status === 'rate_limited'
          ? 429
          : 200;

    res.setHeader('Cache-Control', 'no-store');
    res.status(httpStatus).json(result);
  });

  app.get('/api/stream/:streamId/live.flv', handleFlvStream);
  app.get('/api/stream/:streamId/index.m3u8', handleHlsPlaylist);
  app.get('/api/stream/:streamId/:segment', handleHlsSegment);

  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`Live Viewer server running on http://0.0.0.0:${PORT}`);
  });

  const shutdown = () => {
    cleanupAllLiveHubs();
    cleanupAllStreamWorkers();
    server.close(() => process.exit(0));
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

startServer();
