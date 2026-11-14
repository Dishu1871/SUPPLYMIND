CREATE TABLE manufacturer_brands (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (char_length(name) BETWEEN 2 AND 100),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (id, organization_id)
);

CREATE UNIQUE INDEX manufacturer_brands_org_name_idx
  ON manufacturer_brands (organization_id, lower(name));

CREATE TABLE manufacturer_products (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  brand_id UUID NOT NULL,
  sku TEXT NOT NULL CHECK (char_length(sku) BETWEEN 1 AND 64),
  name TEXT NOT NULL CHECK (char_length(name) BETWEEN 2 AND 160),
  description TEXT NOT NULL DEFAULT '' CHECK (char_length(description) <= 1000),
  pack_size TEXT NOT NULL DEFAULT '' CHECK (char_length(pack_size) <= 80),
  unit_of_measure TEXT NOT NULL DEFAULT 'units' CHECK (char_length(unit_of_measure) BETWEEN 1 AND 24),
  barcode TEXT NOT NULL DEFAULT '' CHECK (char_length(barcode) <= 80),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (id, organization_id),
  FOREIGN KEY (brand_id, organization_id)
    REFERENCES manufacturer_brands (id, organization_id) ON DELETE RESTRICT
);

CREATE UNIQUE INDEX manufacturer_products_org_sku_idx
  ON manufacturer_products (organization_id, lower(sku));

CREATE UNIQUE INDEX manufacturer_products_org_barcode_idx
  ON manufacturer_products (organization_id, lower(barcode))
  WHERE barcode <> '';

CREATE INDEX manufacturer_products_org_active_name_idx
  ON manufacturer_products (organization_id, is_active, name);

CREATE TABLE manufacturer_inventory (
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  product_id UUID NOT NULL,
  on_hand_quantity INTEGER NOT NULL DEFAULT 0 CHECK (on_hand_quantity >= 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (organization_id, product_id),
  FOREIGN KEY (product_id, organization_id)
    REFERENCES manufacturer_products (id, organization_id) ON DELETE CASCADE
);

CREATE TABLE manufacturer_stock_movements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  product_id UUID NOT NULL,
  actor_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  movement_type TEXT NOT NULL CHECK (movement_type IN ('INCREASE', 'DECREASE')),
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  quantity_before INTEGER NOT NULL CHECK (quantity_before >= 0),
  quantity_after INTEGER NOT NULL CHECK (quantity_after >= 0),
  unit_of_measure TEXT NOT NULL CHECK (char_length(unit_of_measure) BETWEEN 1 AND 24),
  reason TEXT NOT NULL CHECK (char_length(reason) BETWEEN 3 AND 300),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (
    (movement_type = 'INCREASE' AND quantity_after = quantity_before + quantity)
    OR (movement_type = 'DECREASE' AND quantity_before = quantity_after + quantity)
  ),
  FOREIGN KEY (product_id, organization_id)
    REFERENCES manufacturer_products (id, organization_id) ON DELETE CASCADE
);

CREATE INDEX manufacturer_stock_movements_org_created_idx
  ON manufacturer_stock_movements (organization_id, created_at DESC);

CREATE INDEX manufacturer_stock_movements_product_created_idx
  ON manufacturer_stock_movements (organization_id, product_id, created_at DESC);
