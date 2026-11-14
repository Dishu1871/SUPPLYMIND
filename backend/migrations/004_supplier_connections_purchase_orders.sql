CREATE TABLE supplier_connection_invitations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  manufacturer_organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  invited_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  expires_at TIMESTAMPTZ NOT NULL,
  accepted_at TIMESTAMPTZ,
  accepted_by UUID REFERENCES users(id) ON DELETE SET NULL,
  wholesale_organization_id UUID REFERENCES organizations(id) ON DELETE SET NULL,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (accepted_at IS NULL OR revoked_at IS NULL),
  CHECK (
    (accepted_at IS NULL AND wholesale_organization_id IS NULL)
    OR (accepted_at IS NOT NULL AND wholesale_organization_id IS NOT NULL)
  )
);

CREATE INDEX supplier_connection_invitations_manufacturer_created_idx
  ON supplier_connection_invitations (manufacturer_organization_id, created_at DESC);

CREATE TABLE supplier_connections (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  manufacturer_organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  wholesale_organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'REVOKED')),
  invitation_id UUID NOT NULL UNIQUE REFERENCES supplier_connection_invitations(id) ON DELETE RESTRICT,
  accepted_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (id, manufacturer_organization_id, wholesale_organization_id)
);

CREATE UNIQUE INDEX supplier_connections_active_pair_idx
  ON supplier_connections (manufacturer_organization_id, wholesale_organization_id)
  WHERE status = 'ACTIVE';

CREATE INDEX supplier_connections_wholesale_idx
  ON supplier_connections (wholesale_organization_id, status, created_at DESC);

CREATE INDEX supplier_connections_manufacturer_idx
  ON supplier_connections (manufacturer_organization_id, status, created_at DESC);

CREATE TABLE wholesale_purchase_orders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  po_number TEXT NOT NULL CHECK (char_length(po_number) BETWEEN 8 AND 40),
  wholesale_organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  manufacturer_organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  supplier_connection_id UUID NOT NULL,
  status TEXT NOT NULL DEFAULT 'SUBMITTED' CHECK (status IN ('SUBMITTED')),
  note TEXT NOT NULL DEFAULT '' CHECK (char_length(note) <= 1000),
  created_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (wholesale_organization_id, po_number),
  UNIQUE (id, wholesale_organization_id, manufacturer_organization_id),
  FOREIGN KEY (supplier_connection_id, manufacturer_organization_id, wholesale_organization_id)
    REFERENCES supplier_connections (id, manufacturer_organization_id, wholesale_organization_id)
    ON DELETE RESTRICT
);

CREATE INDEX wholesale_purchase_orders_manufacturer_created_idx
  ON wholesale_purchase_orders (manufacturer_organization_id, created_at DESC);

CREATE INDEX wholesale_purchase_orders_wholesale_created_idx
  ON wholesale_purchase_orders (wholesale_organization_id, created_at DESC);

CREATE TABLE wholesale_purchase_order_lines (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  purchase_order_id UUID NOT NULL,
  wholesale_organization_id UUID NOT NULL,
  manufacturer_organization_id UUID NOT NULL,
  product_id UUID NOT NULL,
  product_name TEXT NOT NULL,
  sku TEXT NOT NULL,
  pack_size TEXT NOT NULL DEFAULT '',
  unit_of_measure TEXT NOT NULL,
  requested_quantity INTEGER NOT NULL CHECK (requested_quantity > 0),
  availability_at_submission INTEGER NOT NULL CHECK (availability_at_submission >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  FOREIGN KEY (purchase_order_id, wholesale_organization_id, manufacturer_organization_id)
    REFERENCES wholesale_purchase_orders (id, wholesale_organization_id, manufacturer_organization_id)
    ON DELETE CASCADE,
  FOREIGN KEY (product_id, manufacturer_organization_id)
    REFERENCES manufacturer_products (id, organization_id)
    ON DELETE RESTRICT,
  UNIQUE (purchase_order_id, product_id)
);

CREATE INDEX wholesale_purchase_order_lines_order_idx
  ON wholesale_purchase_order_lines (purchase_order_id, created_at);
