ALTER TABLE wholesale_warehouse_inventory
  ADD COLUMN reserved_quantity INTEGER NOT NULL DEFAULT 0,
  ADD CONSTRAINT wholesale_warehouse_inventory_reserved_nonnegative_check
    CHECK (reserved_quantity >= 0),
  ADD CONSTRAINT wholesale_warehouse_inventory_reserved_within_stock_check
    CHECK (reserved_quantity <= on_hand_quantity);

CREATE TABLE wholesale_retailer_connection_invitations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  wholesale_organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  invited_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  expires_at TIMESTAMPTZ NOT NULL,
  accepted_at TIMESTAMPTZ,
  accepted_by UUID REFERENCES users(id) ON DELETE SET NULL,
  retailer_organization_id UUID REFERENCES organizations(id) ON DELETE SET NULL,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (accepted_at IS NULL OR revoked_at IS NULL),
  CHECK (
    (accepted_at IS NULL AND retailer_organization_id IS NULL)
    OR (accepted_at IS NOT NULL AND retailer_organization_id IS NOT NULL)
  )
);

CREATE INDEX wholesale_retailer_invitations_org_created_idx
  ON wholesale_retailer_connection_invitations (wholesale_organization_id, created_at DESC);

CREATE TABLE wholesale_retailer_connections (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  wholesale_organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  retailer_organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'REVOKED')),
  invitation_id UUID NOT NULL UNIQUE REFERENCES wholesale_retailer_connection_invitations(id) ON DELETE RESTRICT,
  accepted_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (id, wholesale_organization_id, retailer_organization_id)
);

CREATE UNIQUE INDEX wholesale_retailer_connections_active_pair_idx
  ON wholesale_retailer_connections (wholesale_organization_id, retailer_organization_id)
  WHERE status = 'ACTIVE';

CREATE INDEX wholesale_retailer_connections_retailer_idx
  ON wholesale_retailer_connections (retailer_organization_id, status, created_at DESC);

CREATE TABLE wholesale_retailer_orders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_number TEXT NOT NULL CHECK (char_length(order_number) BETWEEN 8 AND 40),
  wholesale_organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  retailer_organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  connection_id UUID NOT NULL,
  warehouse_id UUID,
  status TEXT NOT NULL DEFAULT 'SUBMITTED' CHECK (status IN (
    'SUBMITTED', 'ACCEPTED', 'PARTIALLY_ACCEPTED', 'REJECTED', 'PREPARING',
    'DISPATCHED', 'IN_TRANSIT', 'DELIVERED', 'RECEIVED'
  )),
  recipient_name TEXT NOT NULL CHECK (char_length(recipient_name) BETWEEN 2 AND 120),
  delivery_address_line1 TEXT NOT NULL CHECK (char_length(delivery_address_line1) BETWEEN 2 AND 200),
  delivery_address_line2 TEXT NOT NULL DEFAULT '' CHECK (char_length(delivery_address_line2) <= 200),
  delivery_city TEXT NOT NULL CHECK (char_length(delivery_city) BETWEEN 2 AND 100),
  delivery_state TEXT NOT NULL DEFAULT '' CHECK (char_length(delivery_state) <= 100),
  delivery_postal_code TEXT NOT NULL DEFAULT '' CHECK (char_length(delivery_postal_code) <= 20),
  delivery_phone TEXT NOT NULL DEFAULT '' CHECK (char_length(delivery_phone) <= 30),
  note TEXT NOT NULL DEFAULT '' CHECK (char_length(note) <= 1000),
  response_note TEXT NOT NULL DEFAULT '' CHECK (char_length(response_note) <= 1000),
  created_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  reviewed_by UUID REFERENCES users(id) ON DELETE SET NULL,
  reviewed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (wholesale_organization_id, order_number),
  UNIQUE (id, wholesale_organization_id, retailer_organization_id),
  FOREIGN KEY (connection_id, wholesale_organization_id, retailer_organization_id)
    REFERENCES wholesale_retailer_connections (id, wholesale_organization_id, retailer_organization_id)
    ON DELETE RESTRICT,
  FOREIGN KEY (warehouse_id, wholesale_organization_id)
    REFERENCES wholesale_warehouses (id, organization_id)
    ON DELETE RESTRICT,
  CHECK (
    (status = 'SUBMITTED' AND reviewed_at IS NULL AND reviewed_by IS NULL AND warehouse_id IS NULL)
    OR (status <> 'SUBMITTED' AND reviewed_at IS NOT NULL AND reviewed_by IS NOT NULL)
  )
);

CREATE INDEX wholesale_retailer_orders_wholesale_idx
  ON wholesale_retailer_orders (wholesale_organization_id, created_at DESC);
CREATE INDEX wholesale_retailer_orders_retailer_idx
  ON wholesale_retailer_orders (retailer_organization_id, created_at DESC);

CREATE TABLE wholesale_retailer_order_lines (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id UUID NOT NULL,
  wholesale_organization_id UUID NOT NULL,
  retailer_organization_id UUID NOT NULL,
  manufacturer_organization_id UUID NOT NULL,
  product_id UUID NOT NULL,
  product_name TEXT NOT NULL,
  sku TEXT NOT NULL,
  pack_size TEXT NOT NULL DEFAULT '',
  unit_of_measure TEXT NOT NULL CHECK (char_length(unit_of_measure) BETWEEN 1 AND 24),
  requested_quantity INTEGER NOT NULL CHECK (requested_quantity > 0),
  accepted_quantity INTEGER NOT NULL DEFAULT 0 CHECK (accepted_quantity >= 0 AND accepted_quantity <= requested_quantity),
  dispatched_quantity INTEGER NOT NULL DEFAULT 0 CHECK (dispatched_quantity >= 0 AND dispatched_quantity <= accepted_quantity),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (order_id, product_id),
  UNIQUE (id, order_id, wholesale_organization_id, retailer_organization_id, manufacturer_organization_id, product_id),
  FOREIGN KEY (order_id, wholesale_organization_id, retailer_organization_id)
    REFERENCES wholesale_retailer_orders (id, wholesale_organization_id, retailer_organization_id)
    ON DELETE CASCADE,
  FOREIGN KEY (wholesale_organization_id, manufacturer_organization_id, product_id)
    REFERENCES wholesale_inventory (wholesale_organization_id, manufacturer_organization_id, product_id)
    ON DELETE RESTRICT
);

CREATE INDEX wholesale_retailer_order_lines_order_idx
  ON wholesale_retailer_order_lines (order_id, created_at);

CREATE TABLE wholesale_retailer_order_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id UUID NOT NULL,
  wholesale_organization_id UUID NOT NULL,
  retailer_organization_id UUID NOT NULL,
  actor_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  event_type TEXT NOT NULL CHECK (event_type IN ('SUBMITTED', 'ACCEPTED', 'PARTIALLY_ACCEPTED', 'REJECTED')),
  status TEXT NOT NULL CHECK (status IN ('SUBMITTED', 'ACCEPTED', 'PARTIALLY_ACCEPTED', 'REJECTED')),
  note TEXT NOT NULL DEFAULT '' CHECK (char_length(note) <= 1000),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  FOREIGN KEY (order_id, wholesale_organization_id, retailer_organization_id)
    REFERENCES wholesale_retailer_orders (id, wholesale_organization_id, retailer_organization_id)
    ON DELETE CASCADE
);

CREATE INDEX wholesale_retailer_order_events_timeline_idx
  ON wholesale_retailer_order_events (order_id, created_at, id);

CREATE TABLE wholesale_retailer_shipments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  shipment_number TEXT NOT NULL CHECK (char_length(shipment_number) BETWEEN 8 AND 40),
  order_id UUID NOT NULL,
  wholesale_organization_id UUID NOT NULL,
  retailer_organization_id UUID NOT NULL,
  warehouse_id UUID NOT NULL,
  status TEXT NOT NULL DEFAULT 'PREPARING' CHECK (status IN ('PREPARING', 'DISPATCHED', 'IN_TRANSIT', 'DELIVERED', 'RECEIVED')),
  transporter_name TEXT NOT NULL CHECK (char_length(transporter_name) BETWEEN 2 AND 100),
  tracking_reference TEXT NOT NULL DEFAULT '' CHECK (char_length(tracking_reference) <= 120),
  estimated_delivery_date DATE,
  note TEXT NOT NULL DEFAULT '' CHECK (char_length(note) <= 1000),
  created_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  dispatched_by UUID REFERENCES users(id) ON DELETE SET NULL,
  dispatched_at TIMESTAMPTZ,
  delivered_at TIMESTAMPTZ,
  received_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (wholesale_organization_id, shipment_number),
  UNIQUE (order_id),
  UNIQUE (id, order_id, wholesale_organization_id, retailer_organization_id),
  FOREIGN KEY (order_id, wholesale_organization_id, retailer_organization_id)
    REFERENCES wholesale_retailer_orders (id, wholesale_organization_id, retailer_organization_id)
    ON DELETE CASCADE,
  FOREIGN KEY (warehouse_id, wholesale_organization_id)
    REFERENCES wholesale_warehouses (id, organization_id)
    ON DELETE RESTRICT,
  CHECK ((status = 'PREPARING' AND dispatched_at IS NULL) OR (status <> 'PREPARING' AND dispatched_at IS NOT NULL)),
  CHECK ((status IN ('DELIVERED', 'RECEIVED') AND delivered_at IS NOT NULL) OR (status NOT IN ('DELIVERED', 'RECEIVED') AND delivered_at IS NULL)),
  CHECK ((status = 'RECEIVED' AND received_at IS NOT NULL) OR (status <> 'RECEIVED' AND received_at IS NULL))
);

CREATE INDEX wholesale_retailer_shipments_retailer_idx
  ON wholesale_retailer_shipments (retailer_organization_id, created_at DESC);

CREATE TABLE wholesale_retailer_shipment_lines (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  shipment_id UUID NOT NULL,
  order_id UUID NOT NULL,
  wholesale_organization_id UUID NOT NULL,
  retailer_organization_id UUID NOT NULL,
  order_line_id UUID NOT NULL,
  manufacturer_organization_id UUID NOT NULL,
  product_id UUID NOT NULL,
  product_name TEXT NOT NULL,
  sku TEXT NOT NULL,
  unit_of_measure TEXT NOT NULL CHECK (char_length(unit_of_measure) BETWEEN 1 AND 24),
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (shipment_id, order_line_id),
  UNIQUE (id, shipment_id, product_id),
  FOREIGN KEY (shipment_id, order_id, wholesale_organization_id, retailer_organization_id)
    REFERENCES wholesale_retailer_shipments (id, order_id, wholesale_organization_id, retailer_organization_id)
    ON DELETE CASCADE,
  FOREIGN KEY (order_line_id, order_id, wholesale_organization_id, retailer_organization_id, manufacturer_organization_id, product_id)
    REFERENCES wholesale_retailer_order_lines (id, order_id, wholesale_organization_id, retailer_organization_id, manufacturer_organization_id, product_id)
    ON DELETE RESTRICT
);

CREATE TABLE wholesale_retailer_shipment_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  shipment_id UUID NOT NULL REFERENCES wholesale_retailer_shipments(id) ON DELETE CASCADE,
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  actor_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  event_type TEXT NOT NULL CHECK (event_type IN ('PREPARED', 'DISPATCHED', 'IN_TRANSIT', 'DELIVERED', 'RECEIVED')),
  status TEXT NOT NULL CHECK (status IN ('PREPARING', 'DISPATCHED', 'IN_TRANSIT', 'DELIVERED', 'RECEIVED')),
  note TEXT NOT NULL DEFAULT '' CHECK (char_length(note) <= 1000),
  location TEXT NOT NULL DEFAULT '' CHECK (char_length(location) <= 200),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX wholesale_retailer_shipment_events_timeline_idx
  ON wholesale_retailer_shipment_events (shipment_id, created_at, id);

CREATE TABLE wholesale_retailer_inventory_movements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  wholesale_organization_id UUID NOT NULL,
  retailer_organization_id UUID NOT NULL,
  warehouse_id UUID NOT NULL,
  manufacturer_organization_id UUID NOT NULL,
  product_id UUID NOT NULL,
  order_id UUID NOT NULL,
  order_line_id UUID NOT NULL,
  shipment_id UUID,
  shipment_line_id UUID,
  actor_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  movement_type TEXT NOT NULL CHECK (movement_type IN ('RESERVE', 'DISPATCH')),
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  on_hand_before INTEGER NOT NULL CHECK (on_hand_before >= 0),
  on_hand_after INTEGER NOT NULL CHECK (on_hand_after >= 0),
  reserved_before INTEGER NOT NULL CHECK (reserved_before >= 0),
  reserved_after INTEGER NOT NULL CHECK (reserved_after >= 0),
  unit_of_measure TEXT NOT NULL CHECK (char_length(unit_of_measure) BETWEEN 1 AND 24),
  note TEXT NOT NULL DEFAULT '' CHECK (char_length(note) <= 1000),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (
    (movement_type = 'RESERVE' AND on_hand_after = on_hand_before AND reserved_after = reserved_before + quantity)
    OR (movement_type = 'DISPATCH' AND on_hand_after = on_hand_before - quantity AND reserved_after = reserved_before - quantity)
  ),
  CHECK ((shipment_id IS NULL) = (shipment_line_id IS NULL)),
  CHECK (movement_type <> 'RESERVE' OR shipment_id IS NULL),
  CHECK (movement_type <> 'DISPATCH' OR shipment_id IS NOT NULL),
  FOREIGN KEY (warehouse_id, wholesale_organization_id)
    REFERENCES wholesale_warehouses (id, organization_id) ON DELETE RESTRICT,
  FOREIGN KEY (wholesale_organization_id, manufacturer_organization_id, product_id)
    REFERENCES wholesale_inventory (wholesale_organization_id, manufacturer_organization_id, product_id) ON DELETE RESTRICT,
  FOREIGN KEY (order_line_id, order_id, wholesale_organization_id, retailer_organization_id, manufacturer_organization_id, product_id)
    REFERENCES wholesale_retailer_order_lines (id, order_id, wholesale_organization_id, retailer_organization_id, manufacturer_organization_id, product_id)
    ON DELETE RESTRICT,
  FOREIGN KEY (shipment_line_id, shipment_id, product_id)
    REFERENCES wholesale_retailer_shipment_lines (id, shipment_id, product_id) ON DELETE RESTRICT
);

CREATE INDEX wholesale_retailer_inventory_movements_org_created_idx
  ON wholesale_retailer_inventory_movements (wholesale_organization_id, created_at DESC);

CREATE INDEX wholesale_retailer_inventory_movements_order_idx
  ON wholesale_retailer_inventory_movements (order_id, created_at DESC);
