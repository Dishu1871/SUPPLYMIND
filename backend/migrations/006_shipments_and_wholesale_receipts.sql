ALTER TABLE wholesale_purchase_order_lines
  ADD COLUMN dispatched_quantity INTEGER NOT NULL DEFAULT 0,
  ADD CONSTRAINT wholesale_purchase_order_lines_dispatched_quantity_nonnegative_check
    CHECK (dispatched_quantity >= 0),
  ADD CONSTRAINT wholesale_purchase_order_lines_dispatched_quantity_check
    CHECK (
      dispatched_quantity = 0
      OR (accepted_quantity IS NOT NULL AND dispatched_quantity <= accepted_quantity)
    ),
  ADD CONSTRAINT wholesale_purchase_order_lines_shipment_scope_unique
    UNIQUE (id, purchase_order_id, product_id, manufacturer_organization_id);

CREATE TABLE manufacturer_shipments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  shipment_number TEXT NOT NULL CHECK (char_length(shipment_number) BETWEEN 8 AND 40),
  purchase_order_id UUID NOT NULL,
  manufacturer_organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  wholesale_organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'PREPARING'
    CHECK (status IN ('PREPARING', 'DISPATCHED', 'IN_TRANSIT', 'DELIVERED', 'PARTIALLY_RECEIVED', 'RECEIVED')),
  transporter_name TEXT NOT NULL CHECK (char_length(transporter_name) BETWEEN 2 AND 100),
  tracking_reference TEXT NOT NULL DEFAULT '' CHECK (char_length(tracking_reference) <= 120),
  estimated_delivery_date DATE,
  note TEXT NOT NULL DEFAULT '' CHECK (char_length(note) <= 1000),
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  dispatched_by UUID REFERENCES users(id) ON DELETE SET NULL,
  dispatched_at TIMESTAMPTZ,
  delivered_at TIMESTAMPTZ,
  received_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (manufacturer_organization_id, shipment_number),
  UNIQUE (id, purchase_order_id, manufacturer_organization_id, wholesale_organization_id),
  FOREIGN KEY (purchase_order_id, wholesale_organization_id, manufacturer_organization_id)
    REFERENCES wholesale_purchase_orders (id, wholesale_organization_id, manufacturer_organization_id)
    ON DELETE CASCADE,
  CHECK (
    (status = 'PREPARING' AND dispatched_at IS NULL)
    OR (status <> 'PREPARING' AND dispatched_at IS NOT NULL)
  ),
  CHECK (
    (status IN ('DELIVERED', 'PARTIALLY_RECEIVED', 'RECEIVED') AND delivered_at IS NOT NULL)
    OR (status NOT IN ('DELIVERED', 'PARTIALLY_RECEIVED', 'RECEIVED') AND delivered_at IS NULL)
  ),
  CHECK ((status = 'RECEIVED' AND received_at IS NOT NULL) OR (status <> 'RECEIVED' AND received_at IS NULL))
);

CREATE INDEX manufacturer_shipments_manufacturer_created_idx
  ON manufacturer_shipments (manufacturer_organization_id, created_at DESC);

CREATE INDEX manufacturer_shipments_wholesale_created_idx
  ON manufacturer_shipments (wholesale_organization_id, created_at DESC);

CREATE INDEX manufacturer_shipments_order_created_idx
  ON manufacturer_shipments (purchase_order_id, created_at DESC);

CREATE TABLE manufacturer_shipment_lines (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  shipment_id UUID NOT NULL,
  purchase_order_id UUID NOT NULL,
  manufacturer_organization_id UUID NOT NULL,
  wholesale_organization_id UUID NOT NULL,
  purchase_order_line_id UUID NOT NULL,
  product_id UUID NOT NULL,
  product_name TEXT NOT NULL,
  sku TEXT NOT NULL,
  pack_size TEXT NOT NULL DEFAULT '',
  unit_of_measure TEXT NOT NULL CHECK (char_length(unit_of_measure) BETWEEN 1 AND 24),
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  received_quantity INTEGER NOT NULL DEFAULT 0 CHECK (received_quantity >= 0 AND received_quantity <= quantity),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (shipment_id, purchase_order_line_id),
  UNIQUE (id, shipment_id, product_id, wholesale_organization_id, manufacturer_organization_id),
  FOREIGN KEY (shipment_id, purchase_order_id, manufacturer_organization_id, wholesale_organization_id)
    REFERENCES manufacturer_shipments (id, purchase_order_id, manufacturer_organization_id, wholesale_organization_id)
    ON DELETE CASCADE,
  FOREIGN KEY (purchase_order_id, purchase_order_line_id, product_id, manufacturer_organization_id)
    REFERENCES wholesale_purchase_order_lines (purchase_order_id, id, product_id, manufacturer_organization_id)
    ON DELETE RESTRICT
);

CREATE INDEX manufacturer_shipment_lines_order_line_idx
  ON manufacturer_shipment_lines (purchase_order_line_id, shipment_id);

CREATE TABLE manufacturer_shipment_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  shipment_id UUID NOT NULL REFERENCES manufacturer_shipments(id) ON DELETE CASCADE,
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  actor_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  event_type TEXT NOT NULL CHECK (event_type IN (
    'PREPARED', 'DISPATCHED', 'IN_TRANSIT', 'DELIVERED', 'PARTIALLY_RECEIVED', 'RECEIVED'
  )),
  status TEXT NOT NULL CHECK (status IN (
    'PREPARING', 'DISPATCHED', 'IN_TRANSIT', 'DELIVERED', 'PARTIALLY_RECEIVED', 'RECEIVED'
  )),
  note TEXT NOT NULL DEFAULT '' CHECK (char_length(note) <= 1000),
  location TEXT NOT NULL DEFAULT '' CHECK (char_length(location) <= 200),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX manufacturer_shipment_events_timeline_idx
  ON manufacturer_shipment_events (shipment_id, created_at, id);

CREATE TABLE wholesale_inventory (
  wholesale_organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  manufacturer_organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  product_id UUID NOT NULL,
  product_name TEXT NOT NULL,
  sku TEXT NOT NULL,
  pack_size TEXT NOT NULL DEFAULT '',
  unit_of_measure TEXT NOT NULL CHECK (char_length(unit_of_measure) BETWEEN 1 AND 24),
  on_hand_quantity INTEGER NOT NULL DEFAULT 0 CHECK (on_hand_quantity >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (wholesale_organization_id, manufacturer_organization_id, product_id),
  FOREIGN KEY (product_id, manufacturer_organization_id)
    REFERENCES manufacturer_products (id, organization_id) ON DELETE CASCADE
);

CREATE INDEX wholesale_inventory_org_product_idx
  ON wholesale_inventory (wholesale_organization_id, lower(product_name));

CREATE TABLE wholesale_inventory_movements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  wholesale_organization_id UUID NOT NULL,
  manufacturer_organization_id UUID NOT NULL,
  product_id UUID NOT NULL,
  shipment_id UUID NOT NULL,
  shipment_line_id UUID NOT NULL,
  actor_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  quantity_before INTEGER NOT NULL CHECK (quantity_before >= 0),
  quantity_after INTEGER NOT NULL CHECK (quantity_after = quantity_before + quantity),
  unit_of_measure TEXT NOT NULL CHECK (char_length(unit_of_measure) BETWEEN 1 AND 24),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  FOREIGN KEY (wholesale_organization_id, manufacturer_organization_id, product_id)
    REFERENCES wholesale_inventory (wholesale_organization_id, manufacturer_organization_id, product_id)
    ON DELETE CASCADE,
  FOREIGN KEY (shipment_line_id, shipment_id, product_id, wholesale_organization_id, manufacturer_organization_id)
    REFERENCES manufacturer_shipment_lines (id, shipment_id, product_id, wholesale_organization_id, manufacturer_organization_id)
    ON DELETE CASCADE
);

CREATE INDEX wholesale_inventory_movements_org_created_idx
  ON wholesale_inventory_movements (wholesale_organization_id, created_at DESC);
