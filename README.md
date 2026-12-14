# CEASER ENGAGEMENT

CEASER Engagement frontend and Node.js API.

## Stage 1 — Backend foundation
- Existing `index.html` is served at `/`.
- Express starts with `npm start`.
- `GET /health` reports service and database health.
- `GET /api/status` reports API capabilities.

## Stage 2 — PostgreSQL order requests
- `POST /api/orders` creates a campaign request.
- `GET /api/orders/:orderId` retrieves an order using its private `x-order-token` header.
- Tracking tokens are generated once and only their SHA-256 hashes are stored.
- Orders begin in `pending_review`; public callers cannot change order status.
- Supported requests are for genuine WhatsApp Channel promotion and post promotion.
- The API does not generate or promise fabricated followers or reactions.

### Create an order
Send JSON to `POST /api/orders`:

```json
{
  "service": "channel_promotion",
  "targetUrl": "https://whatsapp.com/channel/your-public-channel",
  "brief": "Promote this channel to people interested in the topic.",
  "contactEmail": "optional@example.com"
}
```

Supported `service` values: `channel_promotion`, `post_promotion`.

Save the returned `trackingToken`. It is not stored in plaintext and cannot be recovered later.

### Track an order
Request `GET /api/orders/CEA-...` with header `x-order-token: <trackingToken>`.

## Render deployment
- Runtime: Node
- Build command: `npm install`
- Start command: `npm start`
- Add `DATABASE_URL` using the **Internal Database URL** from your Render PostgreSQL instance.
- Set `NODE_ENV=production`.
- Render supplies `PORT` automatically.

Create a Render PostgreSQL database in the same region as the Web Service. The application creates its table and index on startup.

## Local development
Requires Node.js 18+ and PostgreSQL.

```bash
npm install
npm start
```

The existing `index.html` is preserved; the API is served by the same Web Service.
