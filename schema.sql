-- ===========================================================================
-- NANO BURGER - PostgreSQL schema
-- Run with:  psql "$DATABASE_URL" -f schema.sql
-- The application also applies this file automatically on boot (idempotent).
-- ===========================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ---------------------------------------------------------------------------
-- Roles & permissions
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS roles (
  id          SERIAL PRIMARY KEY,
  code        TEXT NOT NULL UNIQUE,
  name_uz     TEXT NOT NULL,
  name_ru     TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS permissions (
  id          SERIAL PRIMARY KEY,
  code        TEXT NOT NULL UNIQUE,
  description TEXT
);

CREATE TABLE IF NOT EXISTS role_permissions (
  role_id       INTEGER NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
  permission_id INTEGER NOT NULL REFERENCES permissions(id) ON DELETE CASCADE,
  PRIMARY KEY (role_id, permission_id)
);

INSERT INTO roles (code, name_uz, name_ru) VALUES
  ('customer', 'Mijoz', 'Клиент'),
  ('super_admin', 'Bosh administrator', 'Суперадминистратор'),
  ('admin', 'Administrator', 'Администратор'),
  ('manager', 'Menejer', 'Менеджер'),
  ('chef', 'Oshpaz', 'Повар'),
  ('courier', 'Kuryer', 'Курьер')
ON CONFLICT (code) DO NOTHING;

INSERT INTO permissions (code, description) VALUES
  ('orders.view', 'View orders'),
  ('orders.manage', 'Change order status'),
  ('dispatch.manage', 'Assign couriers manually'),
  ('products.manage', 'Manage menu and categories'),
  ('employees.manage', 'Create and edit employees'),
  ('customers.manage', 'Manage customers'),
  ('payments.view', 'View payments'),
  ('inventory.manage', 'Manage inventory'),
  ('settings.manage', 'Change restaurant settings'),
  ('reports.view', 'View reports')
ON CONFLICT (code) DO NOTHING;

-- ---------------------------------------------------------------------------
-- Users, employees, sessions
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS users (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  role_id           INTEGER NOT NULL REFERENCES roles(id),
  phone             TEXT UNIQUE,
  email             TEXT UNIQUE,
  full_name         TEXT,
  password_hash     TEXT,
  photo_url         TEXT,
  language          TEXT NOT NULL DEFAULT 'uz',
  status            TEXT NOT NULL DEFAULT 'active'
                    CHECK (status IN ('active', 'suspended', 'pending')),
  telegram_id       BIGINT UNIQUE,
  phone_verified_at TIMESTAMPTZ,
  last_login_at     TIMESTAMPTZ,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS users_role_idx ON users(role_id);
CREATE INDEX IF NOT EXISTS users_phone_idx ON users(phone);

CREATE TABLE IF NOT EXISTS employees (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     UUID NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  position    TEXT,
  hired_at    DATE,
  created_by  UUID REFERENCES users(id) ON DELETE SET NULL,
  approved_at TIMESTAMPTZ,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS sessions (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash   TEXT NOT NULL UNIQUE,
  user_agent   TEXT,
  ip           TEXT,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at   TIMESTAMPTZ NOT NULL,
  revoked_at   TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS sessions_user_idx ON sessions(user_id);
CREATE INDEX IF NOT EXISTS sessions_expiry_idx ON sessions(expires_at);

CREATE TABLE IF NOT EXISTS otp_verifications (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  phone       TEXT NOT NULL,
  code_hash   TEXT NOT NULL,
  purpose     TEXT NOT NULL DEFAULT 'login',
  attempts    INTEGER NOT NULL DEFAULT 0,
  expires_at  TIMESTAMPTZ NOT NULL,
  consumed_at TIMESTAMPTZ,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  ip          TEXT
);
CREATE INDEX IF NOT EXISTS otp_phone_idx ON otp_verifications(phone, created_at DESC);

CREATE TABLE IF NOT EXISTS user_addresses (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  label        TEXT,
  address      TEXT NOT NULL,
  house        TEXT,
  entrance     TEXT,
  floor        TEXT,
  apartment    TEXT,
  instructions TEXT,
  lat          NUMERIC(10, 7),
  lng          NUMERIC(10, 7),
  is_default   BOOLEAN NOT NULL DEFAULT false,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS addresses_user_idx ON user_addresses(user_id);

-- ---------------------------------------------------------------------------
-- Catalog
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS categories (
  id         SERIAL PRIMARY KEY,
  slug       TEXT NOT NULL UNIQUE,
  name_uz    TEXT NOT NULL,
  name_ru    TEXT NOT NULL,
  icon       TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0,
  is_active  BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS products (
  id               SERIAL PRIMARY KEY,
  category_id      INTEGER REFERENCES categories(id) ON DELETE SET NULL,
  slug             TEXT NOT NULL UNIQUE,
  name_uz          TEXT NOT NULL,
  name_ru          TEXT NOT NULL,
  description_uz   TEXT,
  description_ru   TEXT,
  ingredients_uz   TEXT,
  ingredients_ru   TEXT,
  image_url        TEXT,
  price            INTEGER NOT NULL CHECK (price >= 0),
  old_price        INTEGER,
  discount_percent INTEGER NOT NULL DEFAULT 0,
  rating           NUMERIC(2, 1) NOT NULL DEFAULT 0,
  review_count     INTEGER NOT NULL DEFAULT 0,
  is_available     BOOLEAN NOT NULL DEFAULT true,
  is_popular       BOOLEAN NOT NULL DEFAULT false,
  is_new           BOOLEAN NOT NULL DEFAULT false,
  prep_minutes     INTEGER NOT NULL DEFAULT 15,
  sort_order       INTEGER NOT NULL DEFAULT 0,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS products_category_idx ON products(category_id);
CREATE INDEX IF NOT EXISTS products_available_idx ON products(is_available);

CREATE TABLE IF NOT EXISTS product_options (
  id         SERIAL PRIMARY KEY,
  product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  group_name TEXT NOT NULL DEFAULT 'extra',
  name_uz    TEXT NOT NULL,
  name_ru    TEXT NOT NULL,
  price      INTEGER NOT NULL DEFAULT 0,
  is_default BOOLEAN NOT NULL DEFAULT false,
  sort_order INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS product_options_product_idx ON product_options(product_id);

CREATE TABLE IF NOT EXISTS favorites (
  user_id    UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, product_id)
);

-- ---------------------------------------------------------------------------
-- Cart
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS carts (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     UUID REFERENCES users(id) ON DELETE CASCADE,
  guest_token TEXT UNIQUE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS cart_items (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  cart_id     UUID NOT NULL REFERENCES carts(id) ON DELETE CASCADE,
  product_id  INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  quantity    INTEGER NOT NULL DEFAULT 1 CHECK (quantity > 0),
  options     JSONB NOT NULL DEFAULT '[]'::jsonb,
  options_key TEXT NOT NULL DEFAULT '',
  unit_price  INTEGER NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (cart_id, product_id, options_key)
);

-- ---------------------------------------------------------------------------
-- Orders
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS orders (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_number      TEXT NOT NULL UNIQUE,
  customer_id       UUID REFERENCES users(id) ON DELETE SET NULL,
  status            TEXT NOT NULL DEFAULT 'NEW' CHECK (status IN (
                      'NEW', 'ACCEPTED', 'COOKING', 'READY', 'READY_FOR_PICKUP',
                      'COURIER_ASSIGNED', 'AT_RESTAURANT', 'PICKED_UP',
                      'ARRIVED', 'DELIVERED', 'CANCELLED')),
  subtotal          INTEGER NOT NULL DEFAULT 0,
  delivery_fee      INTEGER NOT NULL DEFAULT 0,
  discount          INTEGER NOT NULL DEFAULT 0,
  total             INTEGER NOT NULL DEFAULT 0,
  payment_method    TEXT NOT NULL DEFAULT 'cash'
                    CHECK (payment_method IN ('cash', 'click', 'payme', 'uzum')),
  payment_status    TEXT NOT NULL DEFAULT 'unpaid'
                    CHECK (payment_status IN ('unpaid', 'pending', 'paid', 'failed', 'refunded')),
  customer_name     TEXT,
  phone             TEXT,
  address           TEXT,
  house             TEXT,
  entrance          TEXT,
  floor             TEXT,
  apartment         TEXT,
  delivery_note     TEXT,
  lat               NUMERIC(10, 7),
  lng               NUMERIC(10, 7),
  courier_id        UUID REFERENCES users(id) ON DELETE SET NULL,
  promo_code        TEXT,
  distance_km       NUMERIC(6, 2),
  eta_minutes       INTEGER,
  prep_minutes      INTEGER NOT NULL DEFAULT 15,
  accepted_at       TIMESTAMPTZ,
  cooking_at        TIMESTAMPTZ,
  ready_at          TIMESTAMPTZ,
  handover_at       TIMESTAMPTZ,
  assigned_at       TIMESTAMPTZ,
  at_restaurant_at  TIMESTAMPTZ,
  pickup_confirmed_at TIMESTAMPTZ,
  picked_up_at      TIMESTAMPTZ,
  arrived_at        TIMESTAMPTZ,
  delivered_at      TIMESTAMPTZ,
  cancelled_at      TIMESTAMPTZ,
  cancel_reason     TEXT,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS orders_status_idx ON orders(status);
CREATE INDEX IF NOT EXISTS orders_customer_idx ON orders(customer_id, created_at DESC);
CREATE INDEX IF NOT EXISTS orders_courier_idx ON orders(courier_id, created_at DESC);
CREATE INDEX IF NOT EXISTS orders_created_idx ON orders(created_at DESC);

CREATE TABLE IF NOT EXISTS order_items (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id   UUID NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  product_id INTEGER REFERENCES products(id) ON DELETE SET NULL,
  name_uz    TEXT NOT NULL,
  name_ru    TEXT NOT NULL,
  image_url  TEXT,
  unit_price INTEGER NOT NULL,
  quantity   INTEGER NOT NULL CHECK (quantity > 0),
  options    JSONB NOT NULL DEFAULT '[]'::jsonb,
  line_total INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS order_items_order_idx ON order_items(order_id);

CREATE TABLE IF NOT EXISTS order_events (
  id         BIGSERIAL PRIMARY KEY,
  order_id   UUID NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  type       TEXT NOT NULL,
  actor_id   UUID REFERENCES users(id) ON DELETE SET NULL,
  payload    JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS order_events_order_idx ON order_events(order_id, created_at);

CREATE TABLE IF NOT EXISTS order_status_history (
  id         BIGSERIAL PRIMARY KEY,
  order_id   UUID NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  status     TEXT NOT NULL,
  changed_by UUID REFERENCES users(id) ON DELETE SET NULL,
  note       TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS order_history_order_idx ON order_status_history(order_id, created_at);

-- ---------------------------------------------------------------------------
-- Couriers & dispatch
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS courier_profiles (
  id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id              UUID NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  vehicle_type         TEXT NOT NULL DEFAULT 'bike',
  plate_number         TEXT,
  is_approved          BOOLEAN NOT NULL DEFAULT false,
  status               TEXT NOT NULL DEFAULT 'offline'
                       CHECK (status IN ('online', 'offline', 'busy')),
  rating               NUMERIC(2, 1) NOT NULL DEFAULT 5.0,
  completed_deliveries INTEGER NOT NULL DEFAULT 0,
  current_lat          NUMERIC(10, 7),
  current_lng          NUMERIC(10, 7),
  location_updated_at  TIMESTAMPTZ,
  last_heartbeat_at    TIMESTAMPTZ,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS courier_status_idx ON courier_profiles(status, is_approved);

CREATE TABLE IF NOT EXISTS courier_sessions (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  courier_id      UUID NOT NULL REFERENCES courier_profiles(id) ON DELETE CASCADE,
  socket_id       TEXT,
  connected_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  disconnected_at TIMESTAMPTZ,
  ip              TEXT,
  user_agent      TEXT
);

CREATE TABLE IF NOT EXISTS courier_locations (
  id          BIGSERIAL PRIMARY KEY,
  courier_id  UUID NOT NULL REFERENCES courier_profiles(id) ON DELETE CASCADE,
  order_id    UUID REFERENCES orders(id) ON DELETE SET NULL,
  lat         NUMERIC(10, 7) NOT NULL,
  lng         NUMERIC(10, 7) NOT NULL,
  accuracy    NUMERIC(8, 2),
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS courier_locations_order_idx ON courier_locations(order_id, recorded_at DESC);

CREATE TABLE IF NOT EXISTS courier_availability (
  id         BIGSERIAL PRIMARY KEY,
  courier_id UUID NOT NULL REFERENCES courier_profiles(id) ON DELETE CASCADE,
  status     TEXT NOT NULL,
  reason     TEXT,
  changed_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS courier_dispatch_requests (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id    UUID NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  courier_id  UUID NOT NULL REFERENCES courier_profiles(id) ON DELETE CASCADE,
  wave        INTEGER NOT NULL DEFAULT 1,
  status      TEXT NOT NULL DEFAULT 'pending'
              CHECK (status IN ('pending', 'accepted', 'declined', 'expired', 'superseded')),
  distance_km NUMERIC(6, 2),
  expires_at  TIMESTAMPTZ NOT NULL,
  responded_at TIMESTAMPTZ,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (order_id, courier_id, wave)
);
CREATE INDEX IF NOT EXISTS dispatch_pending_idx ON courier_dispatch_requests(status, expires_at);
CREATE INDEX IF NOT EXISTS dispatch_order_idx ON courier_dispatch_requests(order_id);

CREATE TABLE IF NOT EXISTS courier_assignments (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id    UUID NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  courier_id  UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status      TEXT NOT NULL DEFAULT 'active'
              CHECK (status IN ('active', 'completed', 'cancelled')),
  assigned_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  ended_at    TIMESTAMPTZ,
  ended_reason TEXT
);
-- One active assignment per order, guaranteed by the database itself.
CREATE UNIQUE INDEX IF NOT EXISTS courier_assignments_one_active
  ON courier_assignments(order_id) WHERE status = 'active';
CREATE INDEX IF NOT EXISTS courier_assignments_courier_idx ON courier_assignments(courier_id, status);

-- ---------------------------------------------------------------------------
-- Payments
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS payments (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  -- Small integer reference exposed to payment gateways (Click requires int32).
  prepare_ref   BIGSERIAL UNIQUE,
  order_id      UUID NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  provider      TEXT NOT NULL,
  amount        INTEGER NOT NULL,
  status        TEXT NOT NULL DEFAULT 'pending'
                CHECK (status IN ('pending', 'paid', 'failed', 'cancelled', 'refunded')),
  provider_tx_id TEXT,
  payload       JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS payments_order_idx ON payments(order_id);

-- Older databases created before prepare_ref existed.
ALTER TABLE payments ADD COLUMN IF NOT EXISTS prepare_ref BIGSERIAL;
CREATE UNIQUE INDEX IF NOT EXISTS payments_prepare_ref_key ON payments(prepare_ref);

CREATE TABLE IF NOT EXISTS transactions (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  payment_id UUID REFERENCES payments(id) ON DELETE CASCADE,
  order_id   UUID REFERENCES orders(id) ON DELETE CASCADE,
  type       TEXT NOT NULL,
  amount     INTEGER NOT NULL,
  state      TEXT NOT NULL,
  provider   TEXT,
  raw        JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------------
-- Inventory
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS ingredients (
  id                  SERIAL PRIMARY KEY,
  name_uz             TEXT NOT NULL,
  name_ru             TEXT NOT NULL,
  unit                TEXT NOT NULL DEFAULT 'g',
  stock               NUMERIC(12, 3) NOT NULL DEFAULT 0,
  low_stock_threshold NUMERIC(12, 3) NOT NULL DEFAULT 0,
  cost_per_unit       NUMERIC(12, 2) NOT NULL DEFAULT 0,
  supplier            TEXT,
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS inventory_movements (
  id            BIGSERIAL PRIMARY KEY,
  ingredient_id INTEGER NOT NULL REFERENCES ingredients(id) ON DELETE CASCADE,
  delta         NUMERIC(12, 3) NOT NULL,
  reason        TEXT NOT NULL,
  order_id      UUID REFERENCES orders(id) ON DELETE SET NULL,
  created_by    UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS product_recipes (
  id            SERIAL PRIMARY KEY,
  product_id    INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  ingredient_id INTEGER NOT NULL REFERENCES ingredients(id) ON DELETE CASCADE,
  quantity      NUMERIC(12, 3) NOT NULL,
  UNIQUE (product_id, ingredient_id)
);

-- ---------------------------------------------------------------------------
-- Communication
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS notifications (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type       TEXT NOT NULL,
  title      TEXT NOT NULL,
  body       TEXT,
  data       JSONB NOT NULL DEFAULT '{}'::jsonb,
  is_read    BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS notifications_user_idx ON notifications(user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS push_subscriptions (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  endpoint   TEXT NOT NULL UNIQUE,
  p256dh     TEXT,
  auth       TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS chat_conversations (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id    UUID NOT NULL UNIQUE REFERENCES orders(id) ON DELETE CASCADE,
  customer_id UUID REFERENCES users(id) ON DELETE SET NULL,
  courier_id  UUID REFERENCES users(id) ON DELETE SET NULL,
  status      TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
  closed_at   TIMESTAMPTZ,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS chat_messages (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id UUID NOT NULL REFERENCES chat_conversations(id) ON DELETE CASCADE,
  sender_id       UUID REFERENCES users(id) ON DELETE SET NULL,
  body            TEXT NOT NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  read_at         TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS chat_messages_conv_idx ON chat_messages(conversation_id, created_at);

CREATE TABLE IF NOT EXISTS voice_call_sessions (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id UUID NOT NULL REFERENCES chat_conversations(id) ON DELETE CASCADE,
  caller_id       UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  callee_id       UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status          TEXT NOT NULL DEFAULT 'ringing'
                  CHECK (status IN ('ringing', 'accepted', 'rejected', 'ended', 'missed')),
  started_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  accepted_at     TIMESTAMPTZ,
  ended_at        TIMESTAMPTZ,
  ended_by        UUID REFERENCES users(id) ON DELETE SET NULL
);

-- ---------------------------------------------------------------------------
-- Reviews, promocodes, media, settings, zones, audit
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS reviews (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id    UUID NOT NULL UNIQUE REFERENCES orders(id) ON DELETE CASCADE,
  customer_id UUID REFERENCES users(id) ON DELETE SET NULL,
  courier_id  UUID REFERENCES users(id) ON DELETE SET NULL,
  rating      INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
  comment     TEXT,
  is_published BOOLEAN NOT NULL DEFAULT true,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS reviews_courier_idx ON reviews(courier_id);

CREATE TABLE IF NOT EXISTS promocodes (
  id         SERIAL PRIMARY KEY,
  code       TEXT NOT NULL UNIQUE,
  type       TEXT NOT NULL DEFAULT 'percent' CHECK (type IN ('percent', 'fixed')),
  value      INTEGER NOT NULL,
  min_total  INTEGER NOT NULL DEFAULT 0,
  max_uses   INTEGER,
  uses       INTEGER NOT NULL DEFAULT 0,
  valid_from TIMESTAMPTZ NOT NULL DEFAULT now(),
  valid_to   TIMESTAMPTZ,
  is_active  BOOLEAN NOT NULL DEFAULT true
);

CREATE TABLE IF NOT EXISTS media_files (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  filename    TEXT NOT NULL,
  url         TEXT NOT NULL,
  mime        TEXT,
  size        INTEGER,
  kind        TEXT NOT NULL DEFAULT 'image',
  uploaded_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS restaurant_settings (
  key        TEXT PRIMARY KEY,
  value      JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS delivery_zones (
  id          SERIAL PRIMARY KEY,
  name        TEXT NOT NULL,
  fee         INTEGER NOT NULL DEFAULT 0,
  min_order   INTEGER NOT NULL DEFAULT 0,
  eta_minutes INTEGER NOT NULL DEFAULT 35,
  polygon     JSONB,
  is_active   BOOLEAN NOT NULL DEFAULT true,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id         BIGSERIAL PRIMARY KEY,
  user_id    UUID REFERENCES users(id) ON DELETE SET NULL,
  action     TEXT NOT NULL,
  entity     TEXT,
  entity_id  TEXT,
  ip         TEXT,
  user_agent TEXT,
  meta       JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS audit_created_idx ON audit_logs(created_at DESC);
