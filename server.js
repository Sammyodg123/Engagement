'use strict';

const express = require('express');
const path = require('path');
const crypto = require('crypto');

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const NODE_ENV = process.env.NODE_ENV || 'development';
const POLL_SECRET = String(process.env.ENGAGEMENT_POLL_SECRET || '');
const JOB_TTL_MS = 24 * 60 * 60 * 1000;
const orders = new Map();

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

function safeEqual(a, b) {
  const x = Buffer.from(String(a || ''));
  const y = Buffer.from(String(b || ''));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}
function requireWorker(req, res, next) {
  if (!POLL_SECRET || !safeEqual(req.get('x-poll-secret'), POLL_SECRET)) {
    return res.status(401).json({ ok: false, error: 'Worker authentication failed.' });
  }
  next();
}
function cleanText(value, max) {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}
function validWhatsAppUrl(raw) {
  try {
    const url = new URL(raw);
    const host = url.hostname.toLowerCase().replace(/^www\\./, '');
    return url.protocol === 'https:' && host === 'whatsapp.com' && url.pathname.startsWith('/channel/');
  } catch (_) { return false; }
}
function publicOrder(order) {
  return {
    orderId: order.id,
    service: order.service,
    targetUrl: order.targetUrl,
    brief: order.brief,
    status: order.status,
    createdAt: order.createdAt,
    updatedAt: order.updatedAt
  };
}
function cleanup() {
  const cutoff = Date.now() - JOB_TTL_MS;
  for (const [id, order] of orders) if (order.createdAt < cutoff) orders.delete(id);
}
setInterval(cleanup, 60000).unref?.();

app.get(['/', '/index.html'], (_req, res) => {
  res.sendFile(path.join(__dirname, 'index.html'));
});

app.get('/health', (_req, res) => res.json({
  ok: true,
  service: 'ceaser-engagement',
  stage: 2,
  status: 'online',
  environment: NODE_ENV,
  workerRelay: Boolean(POLL_SECRET),
  timestamp: new Date().toISOString()
}));

app.get('/api/status', (_req, res) => res.json({
  ok: true,
  name: 'CEASER ENGAGEMENT',
  api: 'online',
  stage: 2,
  features: { orders: true, workerRelay: Boolean(POLL_SECRET), database: false }
}));

// Campaign requests are queued for legitimate promotion review; this API does not
// manufacture followers, likes, views, or reactions.
app.post('/api/orders', (req, res) => {
  const service = cleanText(req.body && req.body.service, 40);
  const targetUrl = cleanText(req.body && req.body.targetUrl, 500);
  const brief = cleanText(req.body && req.body.brief, 1000);
  const contactEmail = cleanText(req.body && req.body.contactEmail, 254).toLowerCase();

  if (!['channel_promotion', 'post_promotion'].includes(service)) {
    return res.status(400).json({ ok: false, error: 'Choose a supported WhatsApp promotion service.' });
  }
  if (!validWhatsAppUrl(targetUrl)) {
    return res.status(400).json({ ok: false, error: 'Enter a public WhatsApp Channel link beginning with https://whatsapp.com/channel/.' });
  }
  if (brief.length < 10) return res.status(400).json({ ok: false, error: 'Campaign brief must contain at least 10 characters.' });
  if (contactEmail && !/^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/.test(contactEmail)) {
    return res.status(400).json({ ok: false, error: 'Enter a valid contact email address.' });
  }

  const id = 'CEA-' + crypto.randomBytes(5).toString('hex').toUpperCase();
  const trackingToken = crypto.randomBytes(32).toString('hex');
  const now = Date.now();
  const order = {
    id, service, targetUrl, brief, contactEmail: contactEmail || null,
    tokenHash: crypto.createHash('sha256').update(trackingToken).digest('hex'),
    status: 'pending_review', createdAt: now, updatedAt: now
  };
  orders.set(id, order);
  res.status(201).json({
    ok: true,
    message: 'Campaign request received for review.',
    order: publicOrder(order),
    trackingToken
  });
});

// Private order tracking: keep the tracking token private.
app.get('/api/orders/:orderId', (req, res) => {
  const order = orders.get(cleanText(req.params.orderId, 32));
  const token = cleanText(req.get('x-order-token'), 128);
  const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
  if (!order || !token || !safeEqual(tokenHash, order.tokenHash)) {
    return res.status(404).json({ ok: false, error: 'Order not found.' });
  }
  res.json({ ok: true, order: publicOrder(order) });
});

// Same relay contract as CEASER Bot-bug: worker polls for pending jobs.
app.get('/api/pending-jobs', requireWorker, (_req, res) => {
  const pending = [];
  for (const order of orders.values()) {
    if (order.status !== 'pending_review') continue;
    order.status = 'sent_to_worker';
    order.updatedAt = Date.now();
    pending.push({
      id: order.id,
      type: 'campaign_review',
      service: order.service,
      targetUrl: order.targetUrl,
      brief: order.brief,
      createdAt: order.createdAt
    });
  }
  res.json(pending);
});

app.post('/api/job/:id/result', requireWorker, (req, res) => {
  const order = orders.get(cleanText(req.params.id, 32));
  if (!order) return res.status(404).json({ ok: false, error: 'Order not found or expired.' });

  if (req.body && (req.body.error || req.body.success === false)) {
    order.status = 'needs_attention';
    order.workerMessage = cleanText(req.body.error, 200) || 'Worker could not process this request.';
  } else {
    // A worker result records review/processing only; it cannot claim artificial engagement.
    order.status = 'in_review';
    order.workerMessage = cleanText(req.body.message, 200) || 'Campaign received by the worker for review.';
  }
  order.updatedAt = Date.now();
  res.json({ ok: true, orderId: order.id, status: order.status });
});

app.use('/api', (_req, res) => res.status(404).json({ ok: false, error: 'API route not found.' }));
app.use((err, _req, res, _next) => {
  console.error('[engagement:error]', err.message || err);
  res.status(500).json({ ok: false, error: 'An unexpected server error occurred.' });
});

app.listen(PORT, '0.0.0.0', () => {
  console.log('[CEASER ENGAGEMENT] Server listening on ' + PORT);
  console.log('[CEASER ENGAGEMENT] Worker relay: ' + (POLL_SECRET ? 'secured' : 'not configured'));
});
