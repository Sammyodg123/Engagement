# CEASER ENGAGEMENT

CEASER Engagement frontend and Node.js API foundation.

## Stage 1

- Existing `index.html` is served at `/`.
- Express backend starts with `npm start`.
- `GET /health` reports service health.
- `GET /api/status` reports the API stage and enabled capabilities.

This stage does not create orders, trigger WhatsApp activity, or connect a Pterodactyl worker. Those integrations are separate later stages.

## Run locally

Requires Node.js 18 or newer.

```bash
npm install
npm start
```

Open `http://localhost:3000`.

Health check: `http://localhost:3000/health`

## Deploy on Render

Create a **Web Service** for this repository:

- Runtime: Node
- Branch: `main`
- Build command: `npm install`
- Start command: `npm start`

Render supplies the `PORT` environment variable automatically. Set `NODE_ENV=production` if desired. No other environment variables are required for Stage 1.

The existing Static Site can remain online while this Web Service is tested. Once the Web Service is verified, its URL can become the main site URL.
