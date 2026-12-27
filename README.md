# Twiggy Genie

Twiggy Genie is a local-first food discovery and ordering assistant built with Node.js, Express, a local JSON catalogue and a Model Context Protocol (MCP) server.

## Included capabilities

- Account registration and login with salted scrypt password hashes.
- Saved food profile: diet, allergens, delivery address, city and default budget.
- Chat-based dish discovery using the local catalogue and MCP.
- Combined filters: diet, Jain-friendly, allergens, price, spice, preparation time and rating.
- Sorting and paginated dish results.
- Restaurant discovery by city, cuisine, rating and dietary menu availability.
- Restaurant detail and menu lookup.
- MCP tools: `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order` (plus the original stdio MCP server and dish search).
- Per-user server-side cart with quantity controls and browser-side display persistence.
- Authenticated delivery address capture, preview-before-place confirmation, order history, status simulation and cancellation.
- Responsive Twiggy Genie branded frontend.
- Dataset verification script.

## Run locally

1. Install Node.js 18 or newer.
2. Open this folder in VS Code / terminal.
3. Install dependencies:

   ```bash
   npm install
   ```

4. Copy `.env.example` to `.env` if you want to customize the port.
5. Start the app:

   ```bash
   npm start
   ```

6. Open `http://localhost:3000`.

## Verification

```bash
npm test
npm run check
```

`npm test` verifies that the supplied seed data is intact, identifiers are unique, dish-to-restaurant references are valid, and local user/order stores are initialized.

## Important project notes

- The original `data/restaurants.json`, `data/dishes.json` and `data/intents.json` are retained without rewriting their contents.
- New user accounts are stored in `data/users.json`; placed orders are stored in `data/orders.json`.
- `/mcp` uses the official MCP SDK Streamable HTTP transport in stateless mode. Each request requires a valid per-user bearer token. The legacy stdio server remains available for local MCP use.
- Authentication bearer sessions are persisted in `data/sessions.json` and expire after seven days. This is suitable for local/demo use, not a production security review.
- Delivery status is simulated from elapsed time; this is not live courier GPS tracking. No real payments, courier dispatch, or live inventory are connected.
- Allergy information is based on the provided dataset. Real food preparation can involve cross-contact; users with serious allergies should verify directly with the restaurant.


## Added backend work (2026-12-27)

The original `public/index.html` structure and branding are retained and extended; the supplied restaurant/dish seed data are retained unchanged.

- Added authenticated commerce routes under `/api`: restaurant search, safe menu lookup, cart, order preview, placement, history, tracking and cancellation.
- Added `/api/eval/token` for evaluation users (diet, allergens, city and budget).
- Added an authenticated JSON-RPC MCP endpoint at `/mcp` exposing the eight requested commerce tools.
- Cart state is stored on the authenticated user record; orders include the owning user ID.
- Order previews expire after five minutes and order placement requires the matching confirmation ID. Orders above ₹2,000 require `confirm_high_value: true`.
- Diet and allergen checks are enforced in the commerce service before an item can enter a cart.
- ETA is calculated from preparation minutes plus estimated travel minutes (3 minutes/km); when precise coordinates are unavailable, the service uses a documented fallback of 10 km between different cities and zero travel distance within the same city.
- Delivery stages are simulated from elapsed time. This is not live courier GPS tracking.


## Commerce and MCP verification

Run the evaluation suites with:

```bash
npm run evaluate:e2e
npm run evaluate
```

The end-to-end suite starts a local server and tests **34 HTTP and Streamable HTTP MCP scenarios** against real routes and an official MCP SDK client. Latest run: **34/34 passed (100%)**, **0 constraint violations**, average **0.35 counted tool calls per scenario**, average **16.65 ms** per scenario, and **$0 estimated API cost** (local-only execution). The additional service-level suite covers 28 commerce and guardrail scenarios. Machine-readable reports are in `reports/`. These are local functional checks, not a formal independent audit or live delivery test.

The `/api/eval/token` endpoint accepts `diet` (veg, Jain, eggetarian or non-veg), `allergens`, `city` and `budget`, creates a test user and returns a bearer token for authenticated API and MCP use.

## MCP client configuration

Use `http://localhost:3000/mcp` as the Streamable HTTP MCP endpoint and send `Authorization: Bearer YOUR_TOKEN` with each request. Obtain a development token from `/api/eval/token`, or use the token returned by account registration/login.
