CREATE TABLE customers (
  id uuid PRIMARY KEY,
  phone text NOT NULL UNIQUE CHECK (phone ~ '^\+989[0-9]{9}$'),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE customer_sessions (
  token_hash text PRIMARY KEY,
  customer_id uuid NOT NULL REFERENCES customers(id),
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX customer_sessions_customer_idx ON customer_sessions(customer_id);
CREATE INDEX customer_sessions_expiry_idx ON customer_sessions(expires_at);
CREATE TABLE customer_otp_challenges (
  id uuid PRIMARY KEY,
  guest_id uuid NOT NULL REFERENCES guest_sessions(id),
  phone text NOT NULL CHECK (phone ~ '^\+989[0-9]{9}$'),
  code_hash text NOT NULL,
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 5),
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX customer_otp_phone_latest_idx ON customer_otp_challenges(phone,created_at DESC);
CREATE INDEX customer_otp_expiry_idx ON customer_otp_challenges(expires_at);
ALTER TABLE orders ADD COLUMN customer_id uuid REFERENCES customers(id);
CREATE INDEX orders_customer_latest_idx ON orders(customer_id,created_at DESC,id DESC) WHERE customer_id IS NOT NULL;
CREATE TABLE customer_notifications (
  id uuid PRIMARY KEY,
  customer_id uuid NOT NULL REFERENCES customers(id),
  order_id uuid NOT NULL REFERENCES orders(id),
  status text NOT NULL CHECK (status IN ('pending','preparing','ready','delivered','rejected','cancelled')),
  message text NOT NULL,
  reason text,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  read_at timestamptz
);
CREATE INDEX customer_notifications_latest_idx ON customer_notifications(customer_id,created_at DESC,id DESC);
CREATE INDEX customer_notifications_unread_idx ON customer_notifications(customer_id) WHERE read_at IS NULL;
