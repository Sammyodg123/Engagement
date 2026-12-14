'use strict';

const express = require('express');
const path = require('path');
const crypto = require('crypto');
const { Pool } = require('pg');

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const NODE_ENV = process.env.NODE_ENV || 'development';
const PUBLIC_DIR = __dirname;
const DATABASE_URL = process.env.DATABASE_URL;
const pool = DATABASE_URL ? new Pool({
  connectionString: DATABASE_URL,
  ssl: NODE_ENV === 'production' ? { rejectUnauthorized: false } : undefined,
  max: 10,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 10000
}) : null;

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

let dbReady = false;

async function initializeDatabase() {
  if (!pool) throw new Error('DATABASE_URL is not configured. Add your Render PostgreSQL connection string.');
  await pool.query(`
    CREATE TABLE IF NOT EXISTS engagement_orders (
      id BIGSERIAL PRIMARY KEY,
      order_code VARCHAR(32) UNIQUE NOT NULL,
      service_type VARCHAR(40) NOT NULL CHECK (service_type IN ('channel_promotion', 'post_promotion')),
      target_url TEXT NOT NULL,
      campaign_brief VARCHAR(1000) NOT NULL,
      contact_email VARCHAR(254),
      status VARCHAR(24) NOT NULL DEFAULT 'pending_review' CHECK (status IN ('pending_review', 'approved', 'in_progress', 'completed', 'rejected', 'cancelled')),
      tracking_token_hash CHAR(64) NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await pool.query('CREATE INDEX IF NOT EXISTS engagement_orders_created_at_idx ON engagement_orders (created_at DESC)');
  dbReady = true;
  console.log('[CEASER ENGAGEMENT] PostgreSQL ready');
}

function cleanText(value, max) {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

function validateWhatsAppTarget(raw) {
  try {
    const url = new URL(raw);
    const host = url.hostname.toLowerCase().replace(/^www\./, '');
    return url.protocol === 'https:' && host === 'whatsapp.com' && url.pathname.startsWith('/channel/');
  } catch (_error) {
    return false;
  }
}

function publicOrder(row) {
  return {
    orderId: row.order_code,
    service: row.service_type,
    targetUrl: row.target_url,
    brief: row.campaign_brief,
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

// Keep the existing published homepage unchanged.
app.get(['/', '/index.html'], (_req, res) => {
  res.sendFile(path.join(PUBLIC_DIR, 'index.html'));
});

// Stage 1 health endpoint retained; now also reports database readiness.
app.get('/health', (_req, res) => {
  const healthy = dbReady;
  res.status(healthy ? 200 : 503).json({
    ok: healthy, service: 'ceaser-engagement', stage: 2,
    status: healthy ? 'online' : 'starting', environment: NODE_ENV,
    database: healthy ? 'connected' : 'unavailable', timestamp: new Date().toISOString()
  });
});

// Stage 1 API endpoint retained with current capabilities.
app.get('/api/status', (_req, res) => {
  res.status(200).json({
    ok: true, name: 'CEASER ENGAGEMENT', api: 'online', stage: 2,
    features: { orders: dbReady, workerRelay: false, authentication: false }
  });
});

// Create a campaign request for genuine audience promotion.
app.post('/api/orders', async (req, res, next) => {
  try {
    if (!dbReady) return res.status(503).json({ ok: false, error: 'Order service is temporarily unavailable.' });
    const service = cleanText(req.body && req.body.service, 40);
    const targetUrl = cleanText(req.body && req.body.targetUrl, 500);
    const brief = cleanText(req.body && req.body.brief, 1000);
    const contactEmail = cleanText(req.body && req.body.contactEmail, 254).toLowerCase() || null;

    if (!['channel_promotion', 'post_promotion'].includes(service)) {
      return res.status(400).json({ ok: false, error: 'Choose a supported WhatsApp promotion service.' });
    }
    if (!validateWhatsAppTarget(targetUrl)) {
      return res.status(400).json({ ok: false, error: 'Enter a valid public WhatsApp Channel link beginning with https://whatsapp.com/channel/.' });
    }
    if (brief.length < 10) {
      return res.status(400).json({ ok: false, error: 'Campaign brief must contain at least 10 characters.' });
    }
    if (contactEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contactEmail)) {
      return res.status(400).json({ ok: false, error: 'Enter a valid contact email address.' });
    }

    const trackingToken = crypto.randomBytes(32).toString('hex');
    const tokenHash = crypto.createHash('sha256').update(trackingToken).digest('hex');
    const orderCode = 'CEA-' + crypto.randomBytes(5).toString('hex').toUpperCase();
    const result = await pool.query(
      `INSERT INTO engagement_orders (order_code, service_type, target_url, campaign_brief, contact_email, tracking_token_hash)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING order_code, service_type, target_url, campaign_brief, status, created_at, updated_at`,
      [orderCode, service, targetUrl, brief, contactEmail, tokenHash]
    );
    return res.status(201).json({
      ok: true, message: 'Campaign request received for review.',
      order: publicOrder(result.rows[0]),
      trackingToken,
      tracking: { method: 'send x-order-token header with your tracking token when checking this order' }
    });
  } catch (error) { next(error); }
});

// Private order tracking: the tracking token is returned only at creation.
app.get('/api/orders/:orderId', async (req, res, next) => {
  try {
    if (!dbReady) return res.status(503).json({ ok: false, error: 'Order service is temporarily unavailable.' });
    const token = cleanText(req.get('x-order-token'), 128);
    if (!token) return res.status(401).json({ ok: false, error: 'Order tracking token required.' });
    const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
    const result = await pool.query(
      `SELECT order_code, service_type, target_url, campaign_brief, status, created_at, updated_at
       FROM engagement_orders WHERE order_code = $1 AND tracking_token_hash = $2`,
      [cleanText(req.params.orderId, 32), tokenHash]
    );
    if (!result.rowCount) return res.status(404).json({ ok: false, error: 'Order not found.' });
    return res.json({ ok: true, order: publicOrder(result.rows[0]) });
  } catch (error) { next(error); }
});

app.use('/api', (_req, res) => {
  res.status(404).json({ ok: false, error: 'API route not found.' });
});

app.use((err, _req, res, _next) => {
  console.error('[engagement:error]', err.message || err);
  res.status(500).json({ ok: false, error: 'An unexpected server error occurred.' });
});

async function start() {
  try {
    await initializeDatabase();
    app.listen(PORT, '0.0.0.0', () => {
      console.log('[CEASER ENGAGEMENT] Server listening on port ' + PORT);
      console.log('[CEASER ENGAGEMENT] Environment: ' + NODE_ENV);
    });
  } catch (error) {
    console.error('[CEASER ENGAGEMENT] Startup failed:', error.message || error);
    process.exit(1);
  }
}

process.on('SIGTERM', async () => {
  if (pool) await pool.end().catch(() => {});
  process.exit(0);
});

start();
