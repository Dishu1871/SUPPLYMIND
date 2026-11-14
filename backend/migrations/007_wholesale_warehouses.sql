CREATE TABLE wholesale_warehouses (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (char_length(name) BETWEEN 2 AND 120),
  address_line1 TEXT NOT NULL DEFAULT '' CHECK (char_length(address_line1) <= 200),
  address_line2 TEXT NOT NULL DEFAULT '' CHECK (char_length(address_line2) <= 200),
  city TEXT NOT NULL CHECK (char_length(city) BETWEEN 2 AND 100),
  state TEXT NOT NULL DEFAULT '' CHECK (char_length(state) <= 100),
  postal_code TEXT NOT NULL DEFAULT '' CHECK (char_length(postal_code) <= 20),
  capacity_units INTEGER CHECK (capacity_units IS NULL OR capacity_units > 0),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (id, organization_id)
);

CREATE UNIQUE INDEX wholesale_warehouses_org_name_idx
  ON wholesale_warehouses (organization_id, lower(name));

CREATE INDEX wholesale_warehouses_org_active_name_idx
  ON wholesale_warehouses (organization_id, is_active, lower(name));

CREATE TABLE wholesale_warehouse_inventory (
  wholesale_organization_id UUID NOT NULL,
  warehouse_id UUID NOT NULL,
  manufacturer_organization_id UUID NOT NULL,
  product_id UUID NOT NULL,
  on_hand_quantity INTEGER NOT NULL DEFAULT 0 CHECK (on_hand_quantity >= 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (wholesale_organization_id, warehouse_id, manufacturer_organization_id, product_id),
  FOREIGN KEY (warehouse_id, wholesale_organization_id)
    REFERENCES wholesale_warehouses (id, organization_id) ON DELETE CASCADE,
  FOREIGN KEY (wholesale_organization_id, manufacturer_organization_id, product_id)
    REFERENCES wholesale_inventory (wholesale_organization_id, manufacturer_organization_id, product_id)
    ON DELETE CASCADE
);

CREATE INDEX wholesale_warehouse_inventory_location_idx
  ON wholesale_warehouse_inventory (wholesale_organization_id, warehouse_id, manufacturer_organization_id);

CREATE TABLE wholesale_warehouse_inventory_movements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  transfer_reference UUID NOT NULL DEFAULT gen_random_uuid(),
  wholesale_organization_id UUID NOT NULL,
  warehouse_id UUID,
  manufacturer_organization_id UUID NOT NULL,
  product_id UUID NOT NULL,
  shipment_id UUID,
  shipment_line_id UUID,
  actor_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  movement_type TEXT NOT NULL CHECK (movement_type IN ('RECEIPT', 'TRANSFER_IN', 'TRANSFER_OUT')),
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  quantity_before INTEGER NOT NULL CHECK (quantity_before >= 0),
  quantity_after INTEGER NOT NULL CHECK (quantity_after >= 0),
  unit_of_measure TEXT NOT NULL CHECK (char_length(unit_of_measure) BETWEEN 1 AND 24),
  note TEXT NOT NULL DEFAULT '' CHECK (char_length(note) <= 1000),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (
    (movement_type IN ('RECEIPT', 'TRANSFER_IN') AND quantity_after = quantity_before + quantity)
    OR (movement_type = 'TRANSFER_OUT' AND quantity_before = quantity_after + quantity)
  ),
  CHECK ((shipment_id IS NULL) = (shipment_line_id IS NULL)),
  CHECK (movement_type <> 'RECEIPT' OR shipment_id IS NOT NULL),
  FOREIGN KEY (warehouse_id, wholesale_organization_id)
    REFERENCES wholesale_warehouses (id, organization_id) ON DELETE CASCADE,
  FOREIGN KEY (wholesale_organization_id, manufacturer_organization_id, product_id)
    REFERENCES wholesale_inventory (wholesale_organization_id, manufacturer_organization_id, product_id)
    ON DELETE CASCADE,
  FOREIGN KEY (shipment_line_id, shipment_id, product_id, wholesale_organization_id, manufacturer_organization_id)
    REFERENCES manufacturer_shipment_lines (id, shipment_id, product_id, wholesale_organization_id, manufacturer_organization_id)
    ON DELETE CASCADE
);

CREATE INDEX wholesale_warehouse_inventory_movements_org_created_idx
  ON wholesale_warehouse_inventory_movements (wholesale_organization_id, created_at DESC);

CREATE INDEX wholesale_warehouse_inventory_movements_location_created_idx
  ON wholesale_warehouse_inventory_movements (wholesale_organization_id, warehouse_id, created_at DESC);
