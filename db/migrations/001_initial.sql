CREATE TABLE restaurant (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  name text NOT NULL, description text NOT NULL, address text NOT NULL, phone text NOT NULL,
  currency text NOT NULL DEFAULT 'TOMAN' CHECK (currency = 'TOMAN')
);
CREATE TABLE categories (
  id uuid PRIMARY KEY, name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 100),
  description text NOT NULL DEFAULT '', sort_order integer NOT NULL DEFAULT 0,
  is_active boolean NOT NULL DEFAULT true
);
CREATE TABLE menu_items (
  id uuid PRIMARY KEY, category_id uuid NOT NULL REFERENCES categories(id),
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 100),
  description text NOT NULL DEFAULT '', price integer NOT NULL CHECK (price BETWEEN 1 AND 100000000),
  image_url text NOT NULL, is_available boolean NOT NULL DEFAULT true, is_active boolean NOT NULL DEFAULT true,
  tags text[] NOT NULL DEFAULT '{}', sort_order integer NOT NULL DEFAULT 0
);
CREATE INDEX menu_category_sort_idx ON menu_items(category_id, sort_order, id);
CREATE TABLE restaurant_tables (
  id uuid PRIMARY KEY, name text NOT NULL UNIQUE CHECK (char_length(name) BETWEEN 1 AND 100),
  sort_order integer NOT NULL DEFAULT 0, is_active boolean NOT NULL DEFAULT true
);
CREATE TABLE staff_users (
  id uuid PRIMARY KEY, username text NOT NULL UNIQUE CHECK (username = lower(username)),
  display_name text NOT NULL, password_hash text NOT NULL,
  role text NOT NULL CHECK (role IN ('owner','cashier')), is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE guest_sessions (
  id uuid PRIMARY KEY, token_hash text NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX guest_expiry_idx ON guest_sessions(expires_at);
CREATE TABLE staff_sessions (
  token_hash text PRIMARY KEY, user_id uuid NOT NULL REFERENCES staff_users(id),
  expires_at timestamptz NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX staff_session_user_idx ON staff_sessions(user_id);
CREATE INDEX staff_session_expiry_idx ON staff_sessions(expires_at);
CREATE TABLE orders (
  id uuid PRIMARY KEY, order_number bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
  guest_id uuid NOT NULL REFERENCES guest_sessions(id), table_id uuid NOT NULL REFERENCES restaurant_tables(id),
  table_name text NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','preparing','ready','delivered','rejected','cancelled')),
  payment_status text NOT NULL DEFAULT 'unpaid' CHECK (payment_status IN ('unpaid','paid')),
  subtotal bigint NOT NULL CHECK (subtotal > 0 AND subtotal <= 60000000000),
  total bigint NOT NULL CHECK (total = subtotal), note text NOT NULL DEFAULT '' CHECK (char_length(note) <= 500),
  status_reason text, version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(), updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  paid_at timestamptz,
  CHECK ((payment_status = 'paid') = (paid_at IS NOT NULL)),
  CHECK (NOT (payment_status = 'paid' AND status IN ('rejected','cancelled')))
);
CREATE INDEX orders_latest_idx ON orders(created_at DESC, id DESC);
CREATE INDEX orders_status_latest_idx ON orders(status, created_at DESC, id DESC);
CREATE INDEX orders_guest_idx ON orders(guest_id, id);
CREATE TABLE order_lines (
  order_id uuid NOT NULL REFERENCES orders(id), item_id uuid NOT NULL REFERENCES menu_items(id),
  name text NOT NULL, unit_price integer NOT NULL CHECK (unit_price BETWEEN 1 AND 100000000),
  quantity integer NOT NULL CHECK (quantity BETWEEN 1 AND 20),
  line_total bigint NOT NULL CHECK (line_total = unit_price::bigint * quantity),
  position integer NOT NULL, PRIMARY KEY (order_id,item_id)
);
CREATE TABLE order_idempotency (
  guest_id uuid NOT NULL REFERENCES guest_sessions(id), key uuid NOT NULL,
  body_hash text NOT NULL, order_id uuid NOT NULL REFERENCES orders(id),
  created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (guest_id,key)
);
CREATE TABLE order_events (
  id uuid PRIMARY KEY, order_id uuid NOT NULL REFERENCES orders(id), actor_id uuid REFERENCES staff_users(id),
  actor_name text NOT NULL, type text NOT NULL CHECK (type IN ('created','status_changed','payment_recorded')),
  status text NOT NULL, payment_status text NOT NULL, reason text,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX order_events_order_idx ON order_events(order_id,created_at,id);
CREATE TABLE rate_limits (
  key text PRIMARY KEY, count integer NOT NULL CHECK (count > 0), reset_at timestamptz NOT NULL
);
CREATE INDEX rate_limits_reset_idx ON rate_limits(reset_at);
