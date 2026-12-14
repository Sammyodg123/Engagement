'use strict';

const express = require('express');
const path = require('path');

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const NODE_ENV = process.env.NODE_ENV || 'development';
const PUBLIC_DIR = __dirname;

app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use(express.json({ limit: '32kb' }));
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  next();
});

// Keep the existing published homepage as the root page.
app.get(['/', '/index.html'], (_req, res) => {
  res.sendFile(path.join(PUBLIC_DIR, 'index.html'));
});

// Stage 1 health check for Render and future worker monitoring.
app.get('/health', (_req, res) => {
  res.status(200).json({
    ok: true, service: 'ceaser-engagement', stage: 1, status: 'online',
    environment: NODE_ENV, timestamp: new Date().toISOString()
  });
});

// API identity endpoint. Order and worker APIs come in later stages.
app.get('/api/status', (_req, res) => {
  res.status(200).json({
    ok: true, name: 'CEASER ENGAGEMENT', api: 'online', stage: 1,
    features: { orders: false, workerRelay: false, authentication: false }
  });
});

app.use('/api', (_req, res) => {
  res.status(404).json({ ok: false, error: 'API route not found.' });
});

app.use((err, _req, res, _next) => {
  console.error('[engagement:error]', err.message || err);
  res.status(400).json({ ok: false, error: 'Invalid request.' });
});

app.listen(PORT, '0.0.0.0', () => {
  console.log('[CEASER ENGAGEMENT] Server listening on port ' + PORT);
  console.log('[CEASER ENGAGEMENT] Environment: ' + NODE_ENV);
});
