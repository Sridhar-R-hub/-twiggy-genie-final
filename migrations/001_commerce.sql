-- Embedded cart line items and order events preserve the exact, versioned quote.
CREATE TABLE IF NOT EXISTS twiggy_users (
  id text PRIMARY KEY,
  data jsonb NOT NULL CHECK (jsonb_typeof(data) = 'object'),
  email text GENERATED ALWAYS AS (data->>'email') STORED UNIQUE NOT NULL,
  CHECK (data->>'user_id' = id)
);
CREATE TABLE IF NOT EXISTS twiggy_carts (
  id text PRIMARY KEY REFERENCES twiggy_users(id),
  data jsonb NOT NULL CHECK (data->>'user_id' = id)
);
CREATE TABLE IF NOT EXISTS twiggy_confirmations (
  id text PRIMARY KEY,
  data jsonb NOT NULL CHECK (data->>'confirmation_id' = id),
  user_id text GENERATED ALWAYS AS (data->>'user_id') STORED REFERENCES twiggy_users(id) NOT NULL
);
CREATE TABLE IF NOT EXISTS twiggy_orders (
  id text PRIMARY KEY,
  data jsonb NOT NULL CHECK (data->>'order_id' = id),
  user_id text GENERATED ALWAYS AS (data->>'user_id') STORED REFERENCES twiggy_users(id) NOT NULL,
  idempotency_key text GENERATED ALWAYS AS (data->>'idempotency_key') STORED NOT NULL,
  confirmation_id text GENERATED ALWAYS AS (data->>'confirmation_id') STORED UNIQUE NOT NULL,
  UNIQUE (user_id, idempotency_key)
);
CREATE TABLE IF NOT EXISTS twiggy_groups (
  id text PRIMARY KEY,
  data jsonb NOT NULL CHECK (data->>'share_code' = id),
  user_id text GENERATED ALWAYS AS (data->>'host_user_id') STORED REFERENCES twiggy_users(id) NOT NULL
);
CREATE TABLE IF NOT EXISTS twiggy_proofs (
  id text PRIMARY KEY,
  data jsonb NOT NULL CHECK (data->>'receipt_id' = id),
  user_id text GENERATED ALWAYS AS (data->>'user_id') STORED REFERENCES twiggy_users(id) NOT NULL,
  seq bigint GENERATED ALWAYS AS ((data->>'seq')::bigint) STORED UNIQUE NOT NULL
);
CREATE TABLE IF NOT EXISTS twiggy_firewall (
  id text PRIMARY KEY,
  data jsonb NOT NULL
);
CREATE INDEX IF NOT EXISTS twiggy_orders_user_idx ON twiggy_orders(user_id);
CREATE INDEX IF NOT EXISTS twiggy_confirmations_user_idx ON twiggy_confirmations(user_id);
CREATE INDEX IF NOT EXISTS twiggy_proofs_user_idx ON twiggy_proofs(user_id);
