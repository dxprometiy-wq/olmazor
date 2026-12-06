# NANO BURGER

A complete food-delivery platform for a single premium burger restaurant in Tashkent, Uzbekistan:
customer storefront, kitchen display, courier app, dispatch engine and admin back office — in plain
HTML, CSS and JavaScript with a Node.js/Express/PostgreSQL backend and Socket.IO realtime.

No frameworks, no build step, no TypeScript. Every screen is served as static files from `public/`.

---

## What is inside

| Surface | Files | What it does |
| --- | --- | --- |
| Storefront | `public/index.html`, `menu.*`, `cart.*`, `profile.*` | Hero, categories, 42 seeded dishes, search, product modal with options, server-side cart, checkout with promo codes and four payment methods, order history, addresses, favourites |
| Live tracking | `public/tracking.html/css/js` | Leaflet map with restaurant/customer/courier, status timeline, ETA, chat drawer, WebRTC voice call, post-delivery review |
| Kitchen | `public/chef.html/css/js` | Six-column board (new → cooking → ready → handover → courier), audio alerts, ingredient stock deduction, "KURYERGA TOPSHIRISH" hand-over, pickup confirmation |
| Courier app | `public/courier.html/css/js` | Mobile-first app: online/offline switch, ringing offers with swipe-right accept and countdown, delivery stepper, GPS watch, navigation links, chat, calls, history |
| Back office | `public/admin.html/css/js` | 21 modules: dashboard, orders, dispatch monitor, live courier map, products, categories, media, customers, couriers, employees, payments, transactions, inventory, promocodes, reviews, support chat, reports, notifications, settings, zones, audit log |
| Staff entry | `public/staff-login.html/js` | Password login for all staff roles plus a first-run super-admin setup screen |

Language: Uzbek by default, Russian secondary (`uz` / `ru` dictionaries in `public/shared.js`).
Currency: UZS. One restaurant, one kitchen.

---

## Stack

- **Frontend** — HTML5, CSS3, vanilla ES2019. Leaflet 1.9 and Socket.IO 4.7 from CDN.
- **Backend** — Node.js ≥ 18, Express 4, `pg`, `socket.io`, `multer`, `web-push`, `cookie-parser`, `dotenv`.
- **Database** — PostgreSQL 14+ with a single idempotent `schema.sql` (40 tables) applied on boot.
- **Realtime** — Socket.IO rooms for orders, couriers, conversations and admins.

---

## Quick start

```bash
cp .env.example .env          # then edit DATABASE_URL / SESSION_SECRET / ADMIN_*
npm install
npm start                     # http://localhost:3000
```

The server applies `schema.sql`, seeds the catalogue and restaurant settings on first boot, and
creates the initial super admin from `ADMIN_EMAIL` / `ADMIN_PASSWORD` when no staff account exists.

Need a database? Any PostgreSQL works:

```bash
createdb nano_burger
# .env
DATABASE_URL=postgres://postgres@127.0.0.1:5432/nano_burger
```

The repository also ships a helper that runs a real PostgreSQL from `embedded-postgres`
binaries under `.devtools/` (port 5433, data in `.devtools/pgdata`, both git-ignored):

```bash
.devtools/db.sh start     # start | stop | status
```

---

## Roles and first login

| Role | Entry point | Notes |
| --- | --- | --- |
| `super_admin` / `admin` / `manager` | `/staff-login.html` → `/admin.html` | Created from `ADMIN_EMAIL` / `ADMIN_PASSWORD` |
| `chef` | `/staff-login.html` → `/chef.html` | Created in Admin → Xodimlar |
| `courier` | `/staff-login.html` → `/courier.html` | Created in Admin → Xodimlar, then approved in Admin → Kuryerlar |
| `customer` | `/index.html` | Phone + SMS one-time code |

Customers sign in with a phone number and a 6-digit OTP. With `SMS_PROVIDER=console` the code is
printed to the server log **and**, outside production, returned as `dev_code` so the flow can be
tested without an SMS gateway. Configure `SMS_PROVIDER=http` with `SMS_API_URL` / `SMS_API_KEY` /
`SMS_SENDER` for a real gateway; the provider contract is `POST {phone, message}`.

---

## The order lifecycle

```
NEW → ACCEPTED → COOKING → READY → READY_FOR_PICKUP
    → COURIER_ASSIGNED → AT_RESTAURANT → (kitchen confirms hand-over)
    → PICKED_UP → ARRIVED → DELIVERED
```

**Dispatch.** When the kitchen marks an order ready it calls `startDispatch`, which ranks approved,
online couriers by distance to the restaurant and invites **two at the same time** (`COURIER_OFFER_RECEIVED`
plus `COURIER_RING`). Each offer has a 45-second window. The courier app rings, vibrates and shows a
swipe-to-accept control.

**Exactly one winner.** `acceptOffer` locks the order row with `SELECT … FOR UPDATE`, refuses when
`courier_id` is already set and writes the assignment in the same transaction. A partial unique index
(`courier_assignments_one_active`) makes a second active assignment impossible even under a race.
Losers receive `COURIER_OFFER_CLOSED`; their UI hides the offer.

A sweeper runs every 3 seconds: it expires stale offers, retries with the next nearest couriers,
closes chats after delivery and marks silent couriers offline when their heartbeat stops.

**Delivery proof.** `PICKED_UP` requires the kitchen to have confirmed the hand-over
(`pickup_confirmed_at`). `ARRIVED` is validated against the customer coordinates with
`ARRIVAL_RADIUS_METERS` (default 500 m) and returns `TOO_FAR` with the remaining distance otherwise.
Courier GPS is real: the app uses `navigator.geolocation.watchPosition`, sends positions over
`courier:location` and they are stored in `courier_profiles` and streamed to the customer map.

---

## Payments

All three online providers verify their own signatures; nothing is faked. Without credentials the
endpoint returns `503` instead of a success.

| Provider | Protocol | Env |
| --- | --- | --- |
| Click | SHOP-API, MD5 sign string, `prepare`/`complete` callbacks | `CLICK_SERVICE_ID`, `CLICK_MERCHANT_ID`, `CLICK_SECRET_KEY` |
| Payme | JSON-RPC 2.0, Basic `Paycom:<key>`, `merchant_prepare_id` | `PAYME_MERCHANT_ID`, `PAYME_KEY`, `PAYME_TEST_KEY` |
| Uzum | HMAC-SHA256 webhook signature | `UZUM_MERCHANT_ID`, `UZUM_SECRET_KEY`, `UZUM_API_URL` |

Cash orders create a `payments` row as `pending` and settle it on delivery. Test integrations switch
to sandbox endpoints automatically when the provider key is a test key.

---

## Notifications

- **Telegram** — `TELEGRAM_BOT_TOKEN` plus `ADMIN_CHAT_ID` / `GROUP_CHAT_ID`; new orders and dispatch
  failures are posted to the group. Notifications never block or cancel an order.
- **Web Push** — set `VAPID_PUBLIC`, `VAPID_PRIVATE`, `VAPID_SUBJECT`; subscriptions live in
  `push_subscriptions`.
- **In-app** — the `notifications` table backs the bell in the courier app and the admin panel.
- **Kitchen audio** — the chef board plays generated WebAudio tones (no audio assets), with a
  per-order sound flag.

---

## Voice calls

Voice uses WebRTC peer-to-peer signalling relayed over Socket.IO (`voice:call`, `voice:accept`,
`voice:reject`, `voice:end`, `webrtc:signal`). Only signalling metadata is stored; audio never touches
the server. Configure `STUN_SERVER_URL` and, for mobile networks behind symmetric NAT, `TURN_SERVER_URL`
with `TURN_USERNAME` / `TURN_CREDENTIAL`. Calls are offered only while the delivery chat is open.

---

## Environment

Copy `.env.example`. Every variable is optional except `DATABASE_URL`, `SESSION_SECRET` and
`ADMIN_EMAIL`/`ADMIN_PASSWORD` on the first boot.

```
NODE_ENV, PORT, PUBLIC_URL
DATABASE_URL, SESSION_SECRET, ADMIN_EMAIL, ADMIN_PASSWORD
TELEGRAM_BOT_TOKEN, ADMIN_CHAT_ID, GROUP_CHAT_ID
SMS_PROVIDER, SMS_API_URL, SMS_API_KEY, SMS_SENDER
CLICK_SERVICE_ID, CLICK_MERCHANT_ID, CLICK_SECRET_KEY
PAYME_MERCHANT_ID, PAYME_KEY, PAYME_TEST_KEY
UZUM_MERCHANT_ID, UZUM_SECRET_KEY, UZUM_API_URL
VAPID_PUBLIC, VAPID_PRIVATE, VAPID_SUBJECT
STUN_SERVER_URL, TURN_SERVER_URL, TURN_USERNAME, TURN_CREDENTIAL
STORAGE_*, MAP_PROVIDER, MAP_API_KEY
DISPATCH_INVITE_COUNT, DISPATCH_OFFER_SECONDS, DISPATCH_RETRY_SECONDS, ARRIVAL_RADIUS_METERS
```

Dispatch values, delivery fee, working hours, ETA and arrival radius can also be changed at runtime in
**Admin → Sozlamalar**; the database value wins and the sweeper reads it every cycle.

---

## Project structure

```
server.js                 express app, static hosting, schema + seed on boot
schema.sql                40 tables, constraints, partial unique index for assignments
src/
  config.js  db.js  security.js  session.js  util.js  realtime.js  seed.js
  services/  sms.js telegram.js notify.js webpush.js settings.js orders.js dispatch.js cart.js
  routes/    auth.js catalog.js cart.js orders.js chef.js courier.js admin.js payments.js chat.js notifications.js
public/
  index.*  menu.*  cart.*  profile.*  tracking.*  chef.*  courier.*  admin.*  staff-login.*
  shared.js               i18n, icons, header/footer, API client, modals, toasts
  style.css  tracking.css  chef.css  courier.css  admin.css
  assets/images/          generated food photography
tests/e2e.js              86-assertion end-to-end workflow test
.devtools/db.sh           local PostgreSQL helper (git-ignored binaries and data)
```

---

## Security notes

- Passwords and OTPs are hashed with `scrypt`; session tokens are 256-bit random values stored only as
  HMAC-SHA256 hashes. The cookie is `httpOnly`, `sameSite=lax` and `secure` in production.
- Every admin route is guarded by role; every order, chat and tracking route checks that the caller is
  the customer, the assigned courier or staff.
- Prices are always recomputed on the server from the database at checkout; the browser never sends a
  price.
- Payment callbacks are verified by signature and amount before a state change.
- Uploaded media is limited to images and mp4/webm up to 8 MB.
- `audit_logs` records every sensitive staff action with the IP and user agent.
- CSP `frame-ancestors` allows Telegram framing only; geolocation and microphone are allowed for the
  app's own origin.

---

## Tests

```bash
npm run test:e2e     # requires a running server and database
```

The suite drives the real HTTP API and Socket.IO: OTP login, cart, checkout, chef flow, inventory
deduction, two simultaneous courier offers, a simultaneous accept race (exactly one `200`, one `409`,
one active assignment), pickup gating, live GPS socket, tracking, arrival radius rejection and success,
chat, voice signalling, delivery, review and rating, the no-courier queue, admin notification, manual
assignment and authorisation boundaries. Expected output: `PASSED: 86 FAILED: 0`.

---

## Deploying to Railway

`railway.json` is included.

1. Create a Railway project and add the **PostgreSQL** plugin. `DATABASE_URL` is injected automatically.
2. Set the remaining variables (`SESSION_SECRET`, `ADMIN_EMAIL`, `ADMIN_PASSWORD`, provider keys) in
   the service's **Variables** tab. Do not commit `.env`.
3. Deploy from the repository. The start command is `node server.js`; the healthcheck is `/health`.
4. Set `NODE_ENV=production` and `PUBLIC_URL=https://<your-domain>` so cookies are `secure` and the
   `dev_code` shortcut disappears.
5. The first boot creates the schema, seeds the menu and the super admin. Log in at `/staff-login.html`.

Generated food imagery lives in `public/assets/images/`. Uploaded files go to `public/uploads/`
(git-ignored) — mount a volume there if you keep uploads on a single instance, or point
`STORAGE_*` at an S3-compatible bucket.

---

## Known limits

- SMS delivery requires a real gateway; `console` is development-only by design.
- Payment providers stay disabled (HTTP 503) until real credentials are configured.
- Voice calls need STUN and, on some mobile networks, TURN.
- Leaflet tiles come from OpenStreetMap; use a paid tile provider for heavy traffic.
- The Courier app relies on the browser Geolocation API, which needs HTTPS in production.
