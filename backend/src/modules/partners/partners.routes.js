import { createHash, randomBytes } from "node:crypto";
import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { env } from "../../config/env.js";
import { requireAuth } from "../../auth/session.js";
import { requirePermission } from "../../auth/permissions.js";
import { pool } from "../../db/pool.js";
import { manufacturerOrderResponseSchema, purchaseOrderSchema } from "./partners.schemas.js";

const router = Router();
const linkAttemptLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Too many connection attempts. Please try again later." },
});

function hashToken(token) {
  return createHash("sha256").update(token).digest("hex");
}

function validationError(result) {
  return result.error.issues.map((issue) => issue.message).join(" ");
}

function validateUuidParam(_request, response, next, value) {
  if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(value)) {
    return response.status(400).json({ error: "The requested record identifier is invalid." });
  }
  return next();
}

function requireBusinessType(businessType) {
  return (request, response, next) => {
    if (request.user.businessType !== businessType) {
      return response.status(403).json({ error: "This action is not available to your business type." });
    }
    return next();
  };
}

function handleUniqueConflict(error, response) {
  if (error.code !== "23505") return false;
  if (error.constraint === "supplier_connection_invitations_token_hash_key") {
    response.status(409).json({ error: "Could not create a unique supplier invitation. Please try again." });
  } else if (error.constraint === "wholesale_purchase_orders_wholesale_organization_id_po_number_key") {
    response.status(409).json({ error: "A purchase order with this reference already exists. Please submit again." });
  } else {
    response.status(409).json({ error: "These businesses are already connected or the record already exists." });
  }
  return true;
}

router.param("manufacturerOrganizationId", validateUuidParam);
router.param("invitationId", validateUuidParam);
router.param("purchaseOrderId", validateUuidParam);

// A manufacturer creates a short-lived, one-use link and shares it directly with a wholesale partner.
router.post(
  "/manufacturer/partner-invitations",
  requireAuth,
  requireBusinessType("MANUFACTURER"),
  requirePermission("partners.manage"),
  linkAttemptLimiter,
  async (request, response) => {
    const token = randomBytes(32).toString("base64url");
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
    const result = await pool.query([
      "INSERT INTO supplier_connection_invitations (manufacturer_organization_id, token_hash, invited_by, expires_at)",
      "VALUES ($1, $2, $3, $4)",
      "RETURNING id, expires_at, created_at",
    ].join(" "), [request.user.organization.id, hashToken(token), request.user.id, expiresAt]);
    const invitation = result.rows[0];
    await pool.query([
      "INSERT INTO audit_events (organization_id, actor_user_id, action, entity_type, entity_id, details)",
      "VALUES ($1, $2, 'SUPPLIER_CONNECTION_INVITATION_CREATED', 'supplier_connection_invitation', $3, '{}'::jsonb)",
    ].join(" "), [request.user.organization.id, request.user.id, invitation.id]);
    return response.status(201).json({
      invitation: {
        id: invitation.id,
        expiresAt: invitation.expires_at,
        createdAt: invitation.created_at,
        inviteUrl: env.frontendOrigin.replace(/\/$/, "") + "/supplier-invitations/" + token,
      },
    });
  },
);

router.get(
  "/manufacturer/partner-invitations",
  requireAuth,
  requireBusinessType("MANUFACTURER"),
  requirePermission("partners.read"),
  async (request, response) => {
    const result = await pool.query([
      "SELECT id, expires_at, created_at",
      "FROM supplier_connection_invitations",
      "WHERE manufacturer_organization_id = $1 AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at > NOW()",
      "ORDER BY created_at DESC",
    ].join(" "), [request.user.organization.id]);
    response.json({ invitations: result.rows.map((row) => ({ id: row.id, expiresAt: row.expires_at, createdAt: row.created_at })) });
  },
);

router.delete(
  "/manufacturer/partner-invitations/:invitationId",
  requireAuth,
  requireBusinessType("MANUFACTURER"),
  requirePermission("partners.manage"),
  async (request, response) => {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const result = await client.query([
        "UPDATE supplier_connection_invitations SET revoked_at = NOW()",
        "WHERE id = $1 AND manufacturer_organization_id = $2 AND accepted_at IS NULL AND revoked_at IS NULL",
        "RETURNING id",
      ].join(" "), [request.params.invitationId, request.user.organization.id]);
      if (!result.rows[0]) {
        await client.query("ROLLBACK");
        return response.status(404).json({ error: "That pending supplier invitation was not found." });
      }
      await client.query([
        "INSERT INTO audit_events (organization_id, actor_user_id, action, entity_type, entity_id, details)",
        "VALUES ($1, $2, 'SUPPLIER_CONNECTION_INVITATION_REVOKED', 'supplier_connection_invitation', $3, '{}'::jsonb)",
      ].join(" "), [request.user.organization.id, request.user.id, result.rows[0].id]);
      await client.query("COMMIT");
      return response.status(204).end();
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  },
);

router.get("/supplier-invitations/:token", linkAttemptLimiter, async (request, response) => {
  const result = await pool.query([
    "SELECT i.expires_at, o.id AS manufacturer_organization_id, o.name AS manufacturer_name",
    "FROM supplier_connection_invitations i JOIN organizations o ON o.id = i.manufacturer_organization_id",
    "WHERE i.token_hash = $1 AND i.accepted_at IS NULL AND i.revoked_at IS NULL AND i.expires_at > NOW()",
    "AND o.business_type = 'MANUFACTURER'",
  ].join(" "), [hashToken(request.params.token)]);
  if (!result.rows[0]) return response.status(404).json({ error: "This supplier invitation is invalid, expired, or already used." });
  response.json({ invitation: { manufacturerOrganizationId: result.rows[0].manufacturer_organization_id, manufacturerName: result.rows[0].manufacturer_name, expiresAt: result.rows[0].expires_at } });
});

router.post("/supplier-invitations/:token/accept", requireAuth, requireBusinessType("WHOLESALE"), requirePermission("suppliers.manage"), linkAttemptLimiter, async (request, response) => {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const invitationResult = await client.query([
      "SELECT i.id, i.manufacturer_organization_id, o.name AS manufacturer_name",
      "FROM supplier_connection_invitations i JOIN organizations o ON o.id = i.manufacturer_organization_id",
      "WHERE i.token_hash = $1 AND i.accepted_at IS NULL AND i.revoked_at IS NULL AND i.expires_at > NOW()",
      "AND o.business_type = 'MANUFACTURER' FOR UPDATE OF i",
    ].join(" "), [hashToken(request.params.token)]);
    const invitation = invitationResult.rows[0];
    if (!invitation) {
      await client.query("ROLLBACK");
      return response.status(404).json({ error: "This supplier invitation is invalid, expired, or already used." });
    }

    const wholesaleOrganizationId = request.user.organization.id;
    let connectionResult = await client.query([
      "INSERT INTO supplier_connections",
      "(manufacturer_organization_id, wholesale_organization_id, status, invitation_id, accepted_by)",
      "VALUES ($1, $2, 'ACTIVE', $3, $4)",
      "ON CONFLICT (manufacturer_organization_id, wholesale_organization_id) WHERE status = 'ACTIVE' DO NOTHING",
      "RETURNING id",
    ].join(" "), [invitation.manufacturer_organization_id, wholesaleOrganizationId, invitation.id, request.user.id]);
    let alreadyConnected = false;
    if (!connectionResult.rows[0]) {
      connectionResult = await client.query([
        "SELECT id FROM supplier_connections",
        "WHERE manufacturer_organization_id = $1 AND wholesale_organization_id = $2 AND status = 'ACTIVE'",
      ].join(" "), [invitation.manufacturer_organization_id, wholesaleOrganizationId]);
      alreadyConnected = true;
    }
    const connectionId = connectionResult.rows[0].id;
    await client.query([
      "UPDATE supplier_connection_invitations SET accepted_at = NOW(), accepted_by = $1, wholesale_organization_id = $2",
      "WHERE id = $3",
    ].join(" "), [request.user.id, wholesaleOrganizationId, invitation.id]);
    await client.query([
      "INSERT INTO audit_events (organization_id, actor_user_id, action, entity_type, entity_id, details)",
      "VALUES ($1, $2, 'SUPPLIER_CONNECTION_ACCEPTED', 'supplier_connection', $3, $4::jsonb)",
    ].join(" "), [invitation.manufacturer_organization_id, request.user.id, connectionId, JSON.stringify({ wholesaleOrganizationId, wholesaleName: request.user.organization.name })]);
    await client.query([
      "INSERT INTO audit_events (organization_id, actor_user_id, action, entity_type, entity_id, details)",
      "VALUES ($1, $2, 'SUPPLIER_CONNECTED', 'supplier_connection', $3, $4::jsonb)",
    ].join(" "), [wholesaleOrganizationId, request.user.id, connectionId, JSON.stringify({ manufacturerOrganizationId: invitation.manufacturer_organization_id, manufacturerName: invitation.manufacturer_name })]);
    await client.query("COMMIT");
    return response.status(alreadyConnected ? 200 : 201).json({
      connection: { id: connectionId, manufacturerOrganizationId: invitation.manufacturer_organization_id, manufacturerName: invitation.manufacturer_name },
      alreadyConnected,
    });
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
});

router.get("/manufacturer/partners", requireAuth, requireBusinessType("MANUFACTURER"), requirePermission("partners.read"), async (request, response) => {
  const result = await pool.query([
    "SELECT c.id, c.wholesale_organization_id, o.name AS wholesale_name, c.created_at",
    "FROM supplier_connections c JOIN organizations o ON o.id = c.wholesale_organization_id",
    "WHERE c.manufacturer_organization_id = $1 AND c.status = 'ACTIVE' AND o.business_type = 'WHOLESALE'",
    "ORDER BY lower(o.name)",
  ].join(" "), [request.user.organization.id]);
  response.json({ partners: result.rows.map((row) => ({ id: row.id, wholesaleOrganizationId: row.wholesale_organization_id, wholesaleName: row.wholesale_name, connectedAt: row.created_at })) });
});

router.get("/wholesale/suppliers", requireAuth, requireBusinessType("WHOLESALE"), requirePermission("suppliers.read"), async (request, response) => {
  const result = await pool.query([
    "SELECT c.id, c.manufacturer_organization_id, o.name AS manufacturer_name, c.created_at,",
    "COUNT(p.id) FILTER (WHERE p.is_active = TRUE)::int AS product_count",
    "FROM supplier_connections c JOIN organizations o ON o.id = c.manufacturer_organization_id",
    "LEFT JOIN manufacturer_products p ON p.organization_id = c.manufacturer_organization_id",
    "WHERE c.wholesale_organization_id = $1 AND c.status = 'ACTIVE' AND o.business_type = 'MANUFACTURER'",
    "GROUP BY c.id, o.name",
    "ORDER BY lower(o.name)",
  ].join(" "), [request.user.organization.id]);
  response.json({ suppliers: result.rows.map((row) => ({ id: row.id, manufacturerOrganizationId: row.manufacturer_organization_id, manufacturerName: row.manufacturer_name, productCount: row.product_count, connectedAt: row.created_at })) });
});

router.get("/wholesale/suppliers/:manufacturerOrganizationId/catalog", requireAuth, requireBusinessType("WHOLESALE"), requirePermission("suppliers.read"), async (request, response) => {
  const organizationId = request.user.organization.id;
  const manufacturerId = request.params.manufacturerOrganizationId;
  const connection = await pool.query([
    "SELECT id FROM supplier_connections",
    "WHERE manufacturer_organization_id = $1 AND wholesale_organization_id = $2 AND status = 'ACTIVE'",
  ].join(" "), [manufacturerId, organizationId]);
  if (!connection.rows[0]) return response.status(404).json({ error: "This manufacturer is not connected to your wholesale workspace." });
  const result = await pool.query([
    "SELECT p.id, p.brand_id, b.name AS brand_name, p.sku, p.name, p.pack_size, p.unit_of_measure,",
    "p.barcode, (COALESCE(i.on_hand_quantity, 0) - COALESCE(i.reserved_quantity, 0))::int AS orderable_quantity",
    "FROM manufacturer_products p",
    "JOIN manufacturer_brands b ON b.id = p.brand_id AND b.organization_id = p.organization_id",
    "LEFT JOIN manufacturer_inventory i ON i.organization_id = p.organization_id AND i.product_id = p.id",
    "WHERE p.organization_id = $1 AND p.is_active = TRUE",
    "ORDER BY lower(b.name), lower(p.name)",
  ].join(" "), [manufacturerId]);
  response.json({ products: result.rows.map((row) => ({ id: row.id, brandId: row.brand_id, brandName: row.brand_name, sku: row.sku, name: row.name, packSize: row.pack_size, unitOfMeasure: row.unit_of_measure, barcode: row.barcode, orderableQuantity: row.orderable_quantity })) });
});

router.post("/wholesale/purchase-orders", requireAuth, requireBusinessType("WHOLESALE"), requirePermission("purchase_orders.manage"), async (request, response) => {
  const parsed = purchaseOrderSchema.safeParse(request.body);
  if (!parsed.success) return response.status(400).json({ error: validationError(parsed) });
  const wholesaleOrganizationId = request.user.organization.id;
  const manufacturerOrganizationId = parsed.data.manufacturerOrganizationId;
  const productIds = parsed.data.lines.map((line) => line.productId);
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const connectionResult = await client.query([
      "SELECT id FROM supplier_connections",
      "WHERE manufacturer_organization_id = $1 AND wholesale_organization_id = $2 AND status = 'ACTIVE' FOR SHARE",
    ].join(" "), [manufacturerOrganizationId, wholesaleOrganizationId]);
    const connection = connectionResult.rows[0];
    if (!connection) {
      await client.query("ROLLBACK");
      return response.status(404).json({ error: "Connect to this manufacturer before submitting an order." });
    }
    const productResult = await client.query([
      "SELECT p.id, p.name, p.sku, p.pack_size, p.unit_of_measure,",
      "(COALESCE(i.on_hand_quantity, 0) - COALESCE(i.reserved_quantity, 0))::int AS orderable_quantity",
      "FROM manufacturer_products p LEFT JOIN manufacturer_inventory i",
      "ON i.organization_id = p.organization_id AND i.product_id = p.id",
      "WHERE p.organization_id = $1 AND p.is_active = TRUE AND p.id = ANY($2::uuid[])",
      "FOR SHARE OF p",
    ].join(" "), [manufacturerOrganizationId, productIds]);
    if (productResult.rowCount !== productIds.length) {
      await client.query("ROLLBACK");
      return response.status(400).json({ error: "One or more selected products are unavailable from this supplier." });
    }
    const productsById = new Map(productResult.rows.map((product) => [product.id, product]));
    const poNumber = createPoNumber();
    const orderResult = await client.query([
      "INSERT INTO wholesale_purchase_orders",
      "(po_number, wholesale_organization_id, manufacturer_organization_id, supplier_connection_id, note, created_by)",
      "VALUES ($1, $2, $3, $4, $5, $6)",
      "RETURNING id, po_number, status, created_at",
    ].join(" "), [poNumber, wholesaleOrganizationId, manufacturerOrganizationId, connection.id, parsed.data.note, request.user.id]);
    const order = orderResult.rows[0];
    for (const line of parsed.data.lines) {
      const product = productsById.get(line.productId);
      await client.query([
        "INSERT INTO wholesale_purchase_order_lines",
        "(purchase_order_id, wholesale_organization_id, manufacturer_organization_id, product_id, product_name, sku, pack_size, unit_of_measure, requested_quantity, availability_at_submission)",
        "VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)",
      ].join(" "), [order.id, wholesaleOrganizationId, manufacturerOrganizationId, product.id, product.name, product.sku, product.pack_size, product.unit_of_measure, line.quantity, product.orderable_quantity]);
    }
    await client.query([
      "INSERT INTO audit_events (organization_id, actor_user_id, action, entity_type, entity_id, details)",
      "VALUES ($1, $2, 'WHOLESALE_PURCHASE_ORDER_SUBMITTED', 'wholesale_purchase_order', $3, $4::jsonb)",
    ].join(" "), [wholesaleOrganizationId, request.user.id, order.id, JSON.stringify({ poNumber: order.po_number, manufacturerOrganizationId, lineCount: parsed.data.lines.length })]);
    await client.query([
      "INSERT INTO audit_events (organization_id, actor_user_id, action, entity_type, entity_id, details)",
      "VALUES ($1, $2, 'WHOLESALE_PURCHASE_ORDER_RECEIVED', 'wholesale_purchase_order', $3, $4::jsonb)",
    ].join(" "), [manufacturerOrganizationId, request.user.id, order.id, JSON.stringify({ poNumber: order.po_number, wholesaleOrganizationId, wholesaleName: request.user.organization.name })]);
    await client.query("COMMIT");
    return response.status(201).json({ order: { id: order.id, poNumber: order.po_number, status: order.status, createdAt: order.created_at } });
  } catch (error) {
    await client.query("ROLLBACK");
    if (handleUniqueConflict(error, response)) return;
    throw error;
  } finally {
    client.release();
  }
});

router.get("/wholesale/purchase-orders", requireAuth, requireBusinessType("WHOLESALE"), requirePermission("purchase_orders.read"), async (request, response) => {
  const result = await listPurchaseOrders("wholesale_organization_id", request.user.organization.id);
  response.json({ orders: result.map((row) => mapOrderSummary(row, "manufacturer")) });
});

router.get("/manufacturer/purchase-orders", requireAuth, requireBusinessType("MANUFACTURER"), requirePermission("purchase_orders.read"), async (request, response) => {
  const result = await listPurchaseOrders("manufacturer_organization_id", request.user.organization.id);
  response.json({ orders: result.map((row) => mapOrderSummary(row, "wholesale")) });
});

router.get("/wholesale/purchase-orders/:purchaseOrderId", requireAuth, requireBusinessType("WHOLESALE"), requirePermission("purchase_orders.read"), async (request, response) => {
  const order = await getPurchaseOrder(request.params.purchaseOrderId, "wholesale_organization_id", request.user.organization.id);
  if (!order) return response.status(404).json({ error: "That purchase order was not found in your workspace." });
  response.json({ order });
});

router.get("/manufacturer/purchase-orders/:purchaseOrderId", requireAuth, requireBusinessType("MANUFACTURER"), requirePermission("purchase_orders.read"), async (request, response) => {
  const order = await getPurchaseOrder(request.params.purchaseOrderId, "manufacturer_organization_id", request.user.organization.id);
  if (!order) return response.status(404).json({ error: "That purchase order was not found in your workspace." });
  response.json({ order });
});

router.patch("/manufacturer/purchase-orders/:purchaseOrderId/response", requireAuth, requireBusinessType("MANUFACTURER"), requirePermission("purchase_orders.manage"), async (request, response) => {
  const parsed = manufacturerOrderResponseSchema.safeParse(request.body);
  if (!parsed.success) return response.status(400).json({ error: validationError(parsed) });
  const organizationId = request.user.organization.id;
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const orderResult = await client.query([
      "SELECT id, po_number, wholesale_organization_id, status",
      "FROM wholesale_purchase_orders",
      "WHERE id = $1 AND manufacturer_organization_id = $2 FOR UPDATE",
    ].join(" "), [request.params.purchaseOrderId, organizationId]);
    const order = orderResult.rows[0];
    if (!order) {
      await client.query("ROLLBACK");
      return response.status(404).json({ error: "That purchase order was not found in your workspace." });
    }
    if (order.status !== "SUBMITTED") {
      await client.query("ROLLBACK");
      return response.status(409).json({ error: "This purchase order has already been reviewed." });
    }

    const linesResult = await client.query([
      "SELECT l.id, l.product_id, l.product_name, l.requested_quantity,",
      "i.on_hand_quantity, i.reserved_quantity",
      "FROM wholesale_purchase_order_lines l",
      "JOIN manufacturer_inventory i ON i.product_id = l.product_id AND i.organization_id = l.manufacturer_organization_id",
      "WHERE l.purchase_order_id = $1 AND l.manufacturer_organization_id = $2",
      "ORDER BY l.product_id FOR UPDATE OF i",
    ].join(" "), [order.id, organizationId]);
    if (linesResult.rowCount !== parsed.data.lines.length) {
      await client.query("ROLLBACK");
      return response.status(400).json({ error: "Include one response quantity for every product in this order." });
    }
    const responsesByLineId = new Map(parsed.data.lines.map((line) => [line.lineId, line.acceptedQuantity]));
    const needsNote = linesResult.rows.some((line) => responsesByLineId.get(line.id) !== line.requested_quantity);
    if (needsNote && parsed.data.responseNote.length < 3) {
      await client.query("ROLLBACK");
      return response.status(400).json({ error: "Add a short reason when accepting less than the requested quantity or rejecting the order." });
    }

    for (const line of linesResult.rows) {
      if (!responsesByLineId.has(line.id)) {
        await client.query("ROLLBACK");
        return response.status(400).json({ error: "Include one response quantity for every product in this order." });
      }
      const acceptedQuantity = responsesByLineId.get(line.id);
      if (acceptedQuantity > line.requested_quantity) {
        await client.query("ROLLBACK");
        return response.status(400).json({ error: "An accepted quantity cannot exceed the quantity requested." });
      }
      const availableQuantity = line.on_hand_quantity - line.reserved_quantity;
      if (acceptedQuantity > availableQuantity) {
        await client.query("ROLLBACK");
        return response.status(409).json({ error: line.product_name + " has only " + availableQuantity + " unreserved units available now. Reduce the accepted quantity and try again." });
      }
    }

    const allFullyAccepted = linesResult.rows.every((line) => responsesByLineId.get(line.id) === line.requested_quantity);
    const anyAccepted = linesResult.rows.some((line) => responsesByLineId.get(line.id) > 0);
    const status = allFullyAccepted ? "ACCEPTED" : anyAccepted ? "PARTIALLY_ACCEPTED" : "REJECTED";

    for (const line of linesResult.rows) {
      const acceptedQuantity = responsesByLineId.get(line.id);
      await client.query(
        "UPDATE wholesale_purchase_order_lines SET accepted_quantity = $1 WHERE id = $2 AND purchase_order_id = $3",
        [acceptedQuantity, line.id, order.id],
      );
      if (acceptedQuantity > 0) {
        await client.query([
          "UPDATE manufacturer_inventory SET reserved_quantity = reserved_quantity + $1, updated_at = NOW()",
          "WHERE organization_id = $2 AND product_id = $3",
        ].join(" "), [acceptedQuantity, organizationId, line.product_id]);
      }
    }
    await client.query([
      "UPDATE wholesale_purchase_orders",
      "SET status = $1, manufacturer_response_note = $2, responded_by = $3, responded_at = NOW(), updated_at = NOW()",
      "WHERE id = $4 AND manufacturer_organization_id = $5",
    ].join(" "), [status, parsed.data.responseNote, request.user.id, order.id, organizationId]);
    const auditDetails = JSON.stringify({ poNumber: order.po_number, status, responseNote: parsed.data.responseNote, lineCount: linesResult.rowCount });
    await client.query([
      "INSERT INTO audit_events (organization_id, actor_user_id, action, entity_type, entity_id, details)",
      "VALUES ($1, $2, 'MANUFACTURER_PURCHASE_ORDER_REVIEWED', 'wholesale_purchase_order', $3, $4::jsonb)",
    ].join(" "), [organizationId, request.user.id, order.id, auditDetails]);
    await client.query([
      "INSERT INTO audit_events (organization_id, actor_user_id, action, entity_type, entity_id, details)",
      "VALUES ($1, $2, 'PURCHASE_ORDER_RESPONSE_RECEIVED', 'wholesale_purchase_order', $3, $4::jsonb)",
    ].join(" "), [order.wholesale_organization_id, request.user.id, order.id, JSON.stringify({ poNumber: order.po_number, status, responseNote: parsed.data.responseNote })]);
    await client.query("COMMIT");
    return response.json({ order: { id: order.id, poNumber: order.po_number, status, manufacturerResponseNote: parsed.data.responseNote } });
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
});

async function listPurchaseOrders(column, organizationId) {
  const allowedColumns = new Set(["manufacturer_organization_id", "wholesale_organization_id"]);
  if (!allowedColumns.has(column)) throw new Error("Unexpected purchase order scope.");
  const counterpartColumn = column === "wholesale_organization_id" ? "manufacturer_organization_id" : "wholesale_organization_id";
  const counterpartType = column === "wholesale_organization_id" ? "MANUFACTURER" : "WHOLESALE";
  const result = await pool.query([
    "SELECT o.id, o.po_number, o.status, o.note, o.manufacturer_response_note, o.responded_at, o.created_at,",
    "counterpart.id AS counterpart_organization_id, counterpart.name AS counterpart_name,",
    "COUNT(l.id)::int AS line_count, COALESCE(SUM(l.requested_quantity), 0)::bigint AS total_requested",
    "FROM wholesale_purchase_orders o",
    "JOIN organizations counterpart ON counterpart.id = o." + counterpartColumn + " AND counterpart.business_type = $2",
    "LEFT JOIN wholesale_purchase_order_lines l ON l.purchase_order_id = o.id AND l.wholesale_organization_id = o.wholesale_organization_id AND l.manufacturer_organization_id = o.manufacturer_organization_id",
    "WHERE o." + column + " = $1",
    "GROUP BY o.id, counterpart.id, counterpart.name",
    "ORDER BY o.created_at DESC",
  ].join(" "), [organizationId, counterpartType]);
  return result.rows;
}

async function getPurchaseOrder(purchaseOrderId, organizationColumn, organizationId) {
  const allowedColumns = new Set(["manufacturer_organization_id", "wholesale_organization_id"]);
  if (!allowedColumns.has(organizationColumn)) throw new Error("Unexpected purchase order scope.");
  const counterpartColumn = organizationColumn === "wholesale_organization_id" ? "manufacturer_organization_id" : "wholesale_organization_id";
  const counterpartType = organizationColumn === "wholesale_organization_id" ? "MANUFACTURER" : "WHOLESALE";
  const orderResult = await pool.query([
    "SELECT o.id, o.po_number, o.status, o.note, o.manufacturer_response_note, o.responded_at, o.created_at, o.updated_at,",
    "counterpart.id AS counterpart_organization_id, counterpart.name AS counterpart_name",
    "FROM wholesale_purchase_orders o",
    "JOIN organizations counterpart ON counterpart.id = o." + counterpartColumn + " AND counterpart.business_type = $3",
    "WHERE o.id = $1 AND o." + organizationColumn + " = $2",
  ].join(" "), [purchaseOrderId, organizationId, counterpartType]);
  if (!orderResult.rows[0]) return null;
  const lineResult = await pool.query([
    "SELECT l.id AS line_id, l.product_id, l.product_name, l.sku, l.pack_size, l.unit_of_measure, l.requested_quantity,",
    "l.availability_at_submission, l.accepted_quantity, l.dispatched_quantity,",
    "COALESCE(preparing.prepared_quantity, 0)::int AS preparing_shipment_quantity,",
    "(COALESCE(i.on_hand_quantity, 0) - COALESCE(i.reserved_quantity, 0))::int AS current_available_quantity",
    "FROM wholesale_purchase_order_lines l",
    "LEFT JOIN manufacturer_inventory i ON i.product_id = l.product_id AND i.organization_id = l.manufacturer_organization_id",
    "LEFT JOIN LATERAL (",
    "SELECT SUM(sl.quantity) AS prepared_quantity FROM manufacturer_shipment_lines sl",
    "JOIN manufacturer_shipments s ON s.id = sl.shipment_id AND s.status = 'PREPARING'",
    "WHERE sl.purchase_order_line_id = l.id",
    ") preparing ON TRUE",
    "WHERE l.purchase_order_id = $1 ORDER BY l.created_at, l.product_name",
  ].join(" "), [purchaseOrderId]);
  const row = orderResult.rows[0];
  return {
    id: row.id,
    poNumber: row.po_number,
    status: row.status,
    note: row.note,
    manufacturerResponseNote: row.manufacturer_response_note,
    respondedAt: row.responded_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    counterpartOrganizationId: row.counterpart_organization_id,
    counterpartName: row.counterpart_name,
    lines: lineResult.rows.map((line) => ({ id: line.line_id, productId: line.product_id, productName: line.product_name, sku: line.sku, packSize: line.pack_size, unitOfMeasure: line.unit_of_measure, requestedQuantity: line.requested_quantity, availabilityAtSubmission: line.availability_at_submission, currentAvailableQuantity: line.current_available_quantity, acceptedQuantity: line.accepted_quantity, dispatchedQuantity: line.dispatched_quantity, preparingShipmentQuantity: line.preparing_shipment_quantity })),
  };
}

function mapOrderSummary(row, counterpartRole) {
  return {
    id: row.id,
    poNumber: row.po_number,
    status: row.status,
    note: row.note,
    manufacturerResponseNote: row.manufacturer_response_note,
    respondedAt: row.responded_at,
    createdAt: row.created_at,
    counterpartOrganizationId: row.counterpart_organization_id,
    [counterpartRole === "manufacturer" ? "manufacturerName" : "wholesaleName"]: row.counterpart_name,
    lineCount: row.line_count,
    totalRequested: Number(row.total_requested),
  };
}

function createPoNumber() {
  const date = new Date().toISOString().slice(0, 10).replaceAll("-", "");
  const suffix = randomBytes(4).toString("hex").toUpperCase();
  return "PO-" + date + "-" + suffix;
}

export default router;
