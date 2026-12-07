-- Additive migration: existing orders remain dine-in with their original totals.
ALTER TABLE restaurant ADD COLUMN delivery_fee integer NOT NULL DEFAULT 20000
  CHECK (delivery_fee BETWEEN 0 AND 100000000);

ALTER TABLE orders
  ADD COLUMN fulfillment_type text NOT NULL DEFAULT 'dine_in'
    CHECK (fulfillment_type IN ('dine_in','pickup','delivery')),
  ADD COLUMN delivery_address text,
  ADD COLUMN delivery_fee integer NOT NULL DEFAULT 0 CHECK (delivery_fee BETWEEN 0 AND 100000000),
  ADD COLUMN customer_phone text CHECK (customer_phone IS NULL OR customer_phone ~ '^\+989[0-9]{9}$'),
  ALTER COLUMN table_id DROP NOT NULL,
  -- The cross-column CHECK in 001 is named orders_check by PostgreSQL.
  DROP CONSTRAINT orders_check,
  DROP CONSTRAINT orders_status_check,
  ADD CONSTRAINT orders_total_check CHECK (total = subtotal + delivery_fee),
  ADD CONSTRAINT orders_status_check CHECK (status IN ('pending','preparing','ready','out_for_delivery','delivered','rejected','cancelled')),
  ADD CONSTRAINT orders_fulfillment_details_check CHECK (
    (fulfillment_type = 'dine_in' AND table_id IS NOT NULL AND delivery_address IS NULL AND delivery_fee = 0)
    OR (fulfillment_type = 'pickup' AND table_id IS NULL AND delivery_address IS NULL AND delivery_fee = 0)
    OR (fulfillment_type = 'delivery' AND table_id IS NULL AND delivery_address IS NOT NULL
      AND char_length(btrim(delivery_address)) BETWEEN 10 AND 500)
  ),
  ADD CONSTRAINT orders_courier_status_check CHECK (status <> 'out_for_delivery' OR fulfillment_type = 'delivery');

ALTER TABLE customer_notifications
  DROP CONSTRAINT customer_notifications_status_check,
  ADD CONSTRAINT customer_notifications_status_check
    CHECK (status IN ('pending','preparing','ready','out_for_delivery','delivered','rejected','cancelled'));
