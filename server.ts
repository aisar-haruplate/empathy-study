import 'dotenv/config';
import express, { Request, Response } from 'express';
import path from 'path';
import { transcribeRouter } from './server/routes/transcribe';
import { cleanRouter } from './server/routes/clean';
import { decodeRouter } from './server/routes/decode';
import { crossAnalysisRouter } from './server/routes/crossAnalysis';
import { copilotRouter } from './server/routes/copilot';

const app = express();

// Port 3000 required by AI Studio runtime (accept CLI --port or PORT env var)
const portArgIndex = process.argv.indexOf('--port');
const cliPort =
  portArgIndex !== -1 && process.argv[portArgIndex + 1]
    ? parseInt(process.argv[portArgIndex + 1], 10)
    : null;
const PORT = cliPort || (process.env.PORT ? parseInt(process.env.PORT, 10) : 3000);

process.on('uncaughtException', (err) => {
  console.error('[Uncaught Exception]:', err);
});
process.on('unhandledRejection', (reason, promise) => {
  console.error('[Unhandled Rejection]:', reason, promise);
});

// Enable JSON body parser with 50MB limit for audio base64 uploads
app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ extended: true, limit: '50mb' }));

// Health check (never expose key characters or secrets)
app.get('/api/health', (_req: Request, res: Response) => {
  res.json({
    status: 'ok',
    hasApiKey: Boolean(process.env.GEMINI_API_KEY?.trim()),
    timestamp: new Date().toISOString(),
  });
});

// Google Maps runtime config
app.get('/api/maps/config', (_req: Request, res: Response) => {
  const apiKey = (process.env.GOOGLE_MAPS_API_KEY || process.env.VITE_GOOGLE_MAPS_API_KEY || '').trim();
  const configured = apiKey.length > 5;
  res.json({
    apiKey,
    configured,
    message: configured
      ? undefined
      : 'Google Maps API key is not configured. Set GOOGLE_MAPS_API_KEY or VITE_GOOGLE_MAPS_API_KEY in .env.',
    defaultCenter: { lat: 3.139, lng: 101.6869 }, // Klang Valley / KL
    defaultZoom: 11,
  });
});

// Mount modular domain API routers (preserving exact URL paths & payloads)
app.use(transcribeRouter);
app.use(cleanRouter);
app.use(decodeRouter);
app.use(crossAnalysisRouter);
app.use(copilotRouter);

// Ensure unmatched /api/* requests always return standardized JSON instead of falling through to SPA HTML
app.use('/api', (req: Request, res: Response) => {
  const message = `API endpoint not found: ${req.method} ${req.originalUrl}`;
  res.status(404).json({
    code: 'NOT_FOUND',
    message,
    details: null,
    error: message,
  });
});

// Centralized Express error handler that returns standardized JSON without leaking stack traces or secrets
app.use((err: any, _req: Request, res: Response, _next: express.NextFunction) => {
  console.error('[Express Global Error]:', err);
  if (res.headersSent) return;
  const status = typeof err?.status === 'number' && err.status >= 400 && err.status < 600 ? err.status : 500;
  const code = typeof err?.code === 'string' ? err.code : status >= 500 ? 'INTERNAL_SERVER_ERROR' : 'BAD_REQUEST';
  const safeMessage =
    status >= 500
      ? 'An internal server error occurred. Please retry.'
      : typeof err?.message === 'string' && err.message.trim()
      ? err.message.trim()
      : 'Request could not be processed.';
  res.status(status).json({
    code,
    message: safeMessage,
    details: status < 500 && err?.details ? err.details : null,
    error: safeMessage,
  });
});

// Start Express server and mount Vite dev middleware or production dist/ static assets
async function startServer() {
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server running at http://localhost:${PORT}`);
  });

  server.on('error', (err: any) => {
    if (err.code === 'EADDRINUSE') {
      console.warn(`[Server] Port ${PORT} already in use. Retrying in 1s...`);
      setTimeout(() => {
        server.close();
        server.listen(PORT, '0.0.0.0');
      }, 1000);
    } else {
      console.error('[Server Error]:', err);
    }
  });
}

startServer().catch((err) => {
  console.error('Server failed to start:', err);
});
