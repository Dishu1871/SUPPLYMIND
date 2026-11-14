ALTER TABLE manufacturer_inventory
  ADD COLUMN reserved_quantity INTEGER NOT NULL DEFAULT 0;

ALTER TABLE manufacturer_inventory
  ADD CONSTRAINT manufacturer_inventory_reserved_quantity_check
  CHECK (reserved_quantity >= 0 AND reserved_quantity <= on_hand_quantity);

ALTER TABLE wholesale_purchase_orders
  DROP CONSTRAINT wholesale_purchase_orders_status_check;

ALTER TABLE wholesale_purchase_orders
  ADD COLUMN manufacturer_response_note TEXT NOT NULL DEFAULT ''
    CHECK (char_length(manufacturer_response_note) <= 1000),
  ADD COLUMN responded_by UUID REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN responded_at TIMESTAMPTZ;

ALTER TABLE wholesale_purchase_orders
  ADD CONSTRAINT wholesale_purchase_orders_status_check
  CHECK (status IN ('SUBMITTED', 'ACCEPTED', 'PARTIALLY_ACCEPTED', 'REJECTED'));

ALTER TABLE wholesale_purchase_orders
  ADD CONSTRAINT wholesale_purchase_orders_response_fields_check
  CHECK (
    (status = 'SUBMITTED' AND responded_at IS NULL AND responded_by IS NULL)
    OR (status <> 'SUBMITTED' AND responded_at IS NOT NULL AND responded_by IS NOT NULL)
  );

ALTER TABLE wholesale_purchase_order_lines
  ADD COLUMN accepted_quantity INTEGER
    CHECK (accepted_quantity IS NULL OR (accepted_quantity >= 0 AND accepted_quantity <= requested_quantity));
