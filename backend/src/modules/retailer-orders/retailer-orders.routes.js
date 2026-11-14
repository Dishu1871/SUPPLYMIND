import { createHash, randomBytes } from "node:crypto";
import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { env } from "../../config/env.js";
import { requireAuth } from "../../auth/session.js";
import { requirePermission } from "../../auth/permissions.js";
import { pool } from "../../db/pool.js";
import {
  retailerOrderResponseSchema,
  retailerOrderSchema,
  retailerShipmentReceiptSchema,
  retailerShipmentSchema,
  retailerShipmentStatusSchema,
} from "./retailer-orders.schemas.js";

const router = Router();
const linkAttemptLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Too many connection attempts. Please try again later." },
});

function hashToken(token) { return createHash("sha256").update(token).digest("hex"); }
function validationError(result) { return result.error.issues.map((issue) => issue.message).join(" "); }

function validateUuid(_request, response, next, value) {
  if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(value)) {
    return response.status(400).json({ error: "The requested record identifier is invalid." });
  }
  return next();
}

function requireBusinessType(businessType) {
  return (request, response, next) => {
    if (request.user.businessType !== businessType) return response.status(403).json({ error: "This action is not available to your business type." });
    return next();
  };
}

function makeOrderNumber() {
  return "RTO-" + new Date().toISOString().slice(0, 10).replaceAll("-", "") + "-" + randomBytes(3).toString("hex").toUpperCase();
}

function makeShipmentNumber() {
  return "RDS-" + new Date().toISOString().slice(0, 10).replaceAll("-", "") + "-" + randomBytes(3).toString("hex").toUpperCase();
}

async function writeAudit(client, organizationId, actorUserId, action, entityType, entityId, details = {}) {
  await client.query([
    "INSERT INTO audit_events (organization_id, actor_user_id, action, entity_type, entity_id, details)",
    "VALUES ($1, $2, $3, $4, $5, $6::jsonb)",
  ].join(" "), [organizationId, actorUserId, action, entityType, entityId, JSON.stringify(details)]);
}

async function insertOrderEvent(client, { orderId, wholesaleOrganizationId, retailerOrganizationId, actorUserId, status, note = "" }) {
  await client.query([
    "INSERT INTO wholesale_retailer_order_events",
    "(order_id, wholesale_organization_id, retailer_organization_id, actor_user_id, event_type, status, note)",
    "VALUES ($1, $2, $3, $4, $5, $5, $6)",
  ].join(" "), [orderId, wholesaleOrganizationId, retailerOrganizationId, actorUserId, status, note]);
}

async function insertShipmentEvent(client, { shipmentId, organizationId, actorUserId, eventType, status, note = "", location = "" }) {
  await client.query([
    "INSERT INTO wholesale_retailer_shipment_events",
    "(shipment_id, organization_id, actor_user_id, event_type, status, note, location)",
    "VALUES ($1, $2, $3, $4, $5, $6, $7)",
  ].join(" "), [shipmentId, organizationId, actorUserId, eventType, status, note, location]);
}

async function loadShipment(shipmentId, organizationColumn, organizationId) {
  const counterpartColumn = organizationColumn === "wholesale_organization_id" ? "retailer_organization_id" : "wholesale_organization_id";
  const headerResult = await pool.query([
    "SELECT s.id, s.shipment_number, s.order_id, s.status, s.transporter_name, s.tracking_reference,",
    "s.estimated_delivery_date, s.note, s.created_at, s.dispatched_at, s.delivered_at, s.received_at,",
    "o.order_number, counterpart.name AS counterpart_name, w.name AS warehouse_name,",
    "o.recipient_name, o.delivery_address_line1, o.delivery_address_line2, o.delivery_city, o.delivery_state, o.delivery_postal_code, o.delivery_phone",
    "FROM wholesale_retailer_shipments s",
    "JOIN wholesale_retailer_orders o ON o.id = s.order_id",
    "JOIN organizations counterpart ON counterpart.id = s." + counterpartColumn,
    "JOIN wholesale_warehouses w ON w.id = s.warehouse_id",
    "WHERE s.id = $1 AND s." + organizationColumn + " = $2",
  ].join(" "), [shipmentId, organizationId]);
  const row = headerResult.rows[0];
  if (!row) return null;
  const [lineResult, eventResult] = await Promise.all([
    pool.query([
      "SELECT id, product_name, sku, unit_of_measure, quantity",
      "FROM wholesale_retailer_shipment_lines WHERE shipment_id = $1 ORDER BY created_at, id",
    ].join(" "), [shipmentId]),
    pool.query([
      "SELECT e.id, e.event_type, e.status, e.note, e.location, e.created_at, COALESCE(u.full_name, 'Team member') AS actor_name",
      "FROM wholesale_retailer_shipment_events e LEFT JOIN users u ON u.id = e.actor_user_id",
      "WHERE e.shipment_id = $1 ORDER BY e.created_at, e.id",
    ].join(" "), [shipmentId]),
  ]);
  return {
    id: row.id,
    shipmentNumber: row.shipment_number,
    orderId: row.order_id,
    orderNumber: row.order_number,
    status: row.status,
    transporterName: row.transporter_name,
    trackingReference: row.tracking_reference,
    estimatedDeliveryDate: row.estimated_delivery_date,
    note: row.note,
    createdAt: row.created_at,
    dispatchedAt: row.dispatched_at,
    deliveredAt: row.delivered_at,
    receivedAt: row.received_at,
    counterpartName: row.counterpart_name,
    warehouseName: row.warehouse_name,
    deliveryAddress: [row.recipient_name, row.delivery_address_line1, row.delivery_address_line2, row.delivery_city, row.delivery_state, row.delivery_postal_code].filter(Boolean).join(", "),
    deliveryPhone: row.delivery_phone,
    lines: lineResult.rows.map((line) => ({ id: line.id, productName: line.product_name, sku: line.sku, unitOfMeasure: line.unit_of_measure, quantity: Number(line.quantity) })),
    events: eventResult.rows.map((event) => ({ id: event.id, eventType: event.event_type, status: event.status, note: event.note, location: event.location, actorName: event.actor_name, createdAt: event.created_at })),
  };
}

async function loadOrder(orderId, organizationColumn, organizationId) {
  const counterpartColumn = organizationColumn === "wholesale_organization_id" ? "retailer_organization_id" : "wholesale_organization_id";
  const headerResult = await pool.query([
    "SELECT o.id, o.order_number, o.wholesale_organization_id, o.retailer_organization_id, o.status, o.warehouse_id,",
    "o.recipient_name, o.delivery_address_line1, o.delivery_address_line2, o.delivery_city, o.delivery_state, o.delivery_postal_code,",
    "o.delivery_phone, o.note, o.response_note, o.created_at, o.reviewed_at, counterpart.name AS counterpart_name, w.name AS warehouse_name",
    "FROM wholesale_retailer_orders o",
    "JOIN organizations counterpart ON counterpart.id = o." + counterpartColumn,
    "LEFT JOIN wholesale_warehouses w ON w.id = o.warehouse_id AND w.organization_id = o.wholesale_organization_id",
    "WHERE o.id = $1 AND o." + organizationColumn + " = $2",
  ].join(" "), [orderId, organizationId]);
  const row = headerResult.rows[0];
  if (!row) return null;
  const [lineResult, eventResult, shipmentResult] = await Promise.all([
    pool.query([
      "SELECT id, manufacturer_organization_id, product_id, product_name, sku, pack_size, unit_of_measure,",
      "requested_quantity, accepted_quantity, dispatched_quantity",
      "FROM wholesale_retailer_order_lines WHERE order_id = $1 ORDER BY created_at, id",
    ].join(" "), [orderId]),
    pool.query([
      "SELECT e.id, e.event_type, e.status, e.note, e.created_at, COALESCE(u.full_name, 'Team member') AS actor_name",
      "FROM wholesale_retailer_order_events e LEFT JOIN users u ON u.id = e.actor_user_id",
      "WHERE e.order_id = $1 ORDER BY e.created_at, e.id",
    ].join(" "), [orderId]),
    pool.query("SELECT id FROM wholesale_retailer_shipments WHERE order_id = $1", [orderId]),
  ]);
  const shipment = shipmentResult.rows[0]
    ? await loadShipment(shipmentResult.rows[0].id, organizationColumn, organizationId)
    : null;
  const lines = lineResult.rows.map((line) => ({
    id: line.id,
    manufacturerOrganizationId: line.manufacturer_organization_id,
    productId: line.product_id,
    productName: line.product_name,
    sku: line.sku,
    packSize: line.pack_size,
    unitOfMeasure: line.unit_of_measure,
    requestedQuantity: Number(line.requested_quantity),
    acceptedQuantity: Number(line.accepted_quantity),
    dispatchedQuantity: Number(line.dispatched_quantity),
    remainingQuantity: Number(line.accepted_quantity) - Number(line.dispatched_quantity),
  }));
  return {
    id: row.id,
    orderNumber: row.order_number,
    wholesaleOrganizationId: row.wholesale_organization_id,
    retailerOrganizationId: row.retailer_organization_id,
    status: row.status,
    warehouseId: row.warehouse_id,
    warehouseName: row.warehouse_name,
    counterpartName: row.counterpart_name,
    recipientName: row.recipient_name,
    deliveryAddressLine1: row.delivery_address_line1,
    deliveryAddressLine2: row.delivery_address_line2,
    deliveryCity: row.delivery_city,
    deliveryState: row.delivery_state,
    deliveryPostalCode: row.delivery_postal_code,
    deliveryPhone: row.delivery_phone,
    note: row.note,
    responseNote: row.response_note,
    createdAt: row.created_at,
    reviewedAt: row.reviewed_at,
    lines,
    requestedQuantity: lines.reduce((sum, line) => sum + line.requestedQuantity, 0),
    acceptedQuantity: lines.reduce((sum, line) => sum + line.acceptedQuantity, 0),
    dispatchedQuantity: lines.reduce((sum, line) => sum + line.dispatchedQuantity, 0),
    events: eventResult.rows.map((event) => ({ id: event.id, eventType: event.event_type, status: event.status, note: event.note, actorName: event.actor_name, createdAt: event.created_at })),
    shipment,
  };
}

async function listOrders(organizationColumn, organizationId) {
  const counterpartColumn = organizationColumn === "wholesale_organization_id" ? "retailer_organization_id" : "wholesale_organization_id";
  const result = await pool.query([
    "SELECT o.id, o.order_number, o.status, o.created_at, counterpart.name AS counterpart_name,",
    "COUNT(l.id)::int AS line_count, COALESCE(SUM(l.requested_quantity), 0)::int AS requested_quantity,",
    "COALESCE(SUM(l.accepted_quantity), 0)::int AS accepted_quantity, COALESCE(SUM(l.dispatched_quantity), 0)::int AS dispatched_quantity,",
    "s.shipment_number, s.status AS shipment_status",
    "FROM wholesale_retailer_orders o",
    "JOIN organizations counterpart ON counterpart.id = o." + counterpartColumn,
    "LEFT JOIN wholesale_retailer_order_lines l ON l.order_id = o.id",
    "LEFT JOIN wholesale_retailer_shipments s ON s.order_id = o.id",
    "WHERE o." + organizationColumn + " = $1",
    "GROUP BY o.id, counterpart.name, s.shipment_number, s.status",
    "ORDER BY o.created_at DESC LIMIT 100",
  ].join(" "), [organizationId]);
  return result.rows.map((row) => ({
    id: row.id,
    orderNumber: row.order_number,
    status: row.status,
    counterpartName: row.counterpart_name,
    createdAt: row.created_at,
    lineCount: Number(row.line_count),
    requestedQuantity: Number(row.requested_quantity),
    acceptedQuantity: Number(row.accepted_quantity),
    dispatchedQuantity: Number(row.dispatched_quantity),
    shipmentNumber: row.shipment_number,
    shipmentStatus: row.shipment_status,
  }));
}

router.param("token", (request, response, next, value) => {
  if (typeof value !== "string" || value.length < 30 || value.length > 100) return response.status(400).json({ error: "The invitation identifier is invalid." });
  return next();
});
for (const param of ["retailerOrganizationId", "orderId", "shipmentId"]) router.param(param, validateUuid);

router.get("/retailer-invitations/:token", linkAttemptLimiter, async (request, response) => {
  const result = await pool.query([
    "SELECT i.expires_at, o.id AS wholesale_organization_id, o.name AS wholesale_name",
    "FROM wholesale_retailer_connection_invitations i JOIN organizations o ON o.id = i.wholesale_organization_id",
    "WHERE i.token_hash = $1 AND i.accepted_at IS NULL AND i.revoked_at IS NULL AND i.expires_at > NOW()",
    "AND o.business_type = 'WHOLESALE'",
  ].join(" "), [hashToken(request.params.token)]);
  if (!result.rows[0]) return response.status(404).json({ error: "This retailer invitation is invalid, expired, revoked, or already used." });
  response.json({ invitation: { wholesaleOrganizationId: result.rows[0].wholesale_organization_id, wholesaleName: result.rows[0].wholesale_name, expiresAt: result.rows[0].expires_at } });
});

router.use(requireAuth);

router.post("/wholesale/retailer-invitations", requireBusinessType("WHOLESALE"), requirePermission("retailer_orders.manage"), linkAttemptLimiter, async (request, response) => {
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
  const result = await pool.query([
    "INSERT INTO wholesale_retailer_connection_invitations (wholesale_organization_id, token_hash, invited_by, expires_at)",
    "VALUES ($1, $2, $3, $4) RETURNING id, expires_at, created_at",
  ].join(" "), [request.user.organization.id, hashToken(token), request.user.id, expiresAt]);
  const invitation = result.rows[0];
  await pool.query([
    "INSERT INTO audit_events (organization_id, actor_user_id, action, entity_type, entity_id, details)",
    "VALUES ($1, $2, 'RETAILER_CONNECTION_INVITATION_CREATED', 'retailer_connection_invitation', $3, '{}'::jsonb)",
  ].join(" "), [request.user.organization.id, request.user.id, invitation.id]);
  response.status(201).json({ invitation: {
    id: invitation.id,
    expiresAt: invitation.expires_at,
    createdAt: invitation.created_at,
    inviteUrl: env.frontendOrigin.replace(/\/$/, "") + "/retailer-invitations/" + token,
  } });
});

router.get("/wholesale/retailer-invitations", requireBusinessType("WHOLESALE"), requirePermission("retailer_orders.read"), async (request, response) => {
  const result = await pool.query([
    "SELECT id, expires_at, created_at FROM wholesale_retailer_connection_invitations",
    "WHERE wholesale_organization_id = $1 AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at > NOW()",
    "ORDER BY created_at DESC",
  ].join(" "), [request.user.organization.id]);
  response.json({ invitations: result.rows.map((row) => ({ id: row.id, expiresAt: row.expires_at, createdAt: row.created_at })) });
});

router.get("/wholesale/retailers", requireBusinessType("WHOLESALE"), requirePermission("retailer_orders.read"), async (request, response) => {
  const result = await pool.query([
    "SELECT c.id, c.retailer_organization_id, o.name AS retailer_name, c.created_at,",
    "COUNT(DISTINCT order_row.id)::int AS order_count",
    "FROM wholesale_retailer_connections c JOIN organizations o ON o.id = c.retailer_organization_id",
    "LEFT JOIN wholesale_retailer_orders order_row ON order_row.connection_id = c.id",
    "WHERE c.wholesale_organization_id = $1 AND c.status = 'ACTIVE' AND o.business_type = 'RETAILER'",
    "GROUP BY c.id, o.name ORDER BY lower(o.name)",
  ].join(" "), [request.user.organization.id]);
  response.json({ retailers: result.rows.map((row) => ({ id: row.id, retailerOrganizationId: row.retailer_organization_id, retailerName: row.retailer_name, orderCount: Number(row.order_count), connectedAt: row.created_at })) });
});

router.delete("/wholesale/retailer-invitations/:invitationId", requireBusinessType("WHOLESALE"), requirePermission("retailer_orders.manage"), async (request, response) => {
  if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(request.params.invitationId)) return response.status(400).json({ error: "The requested record identifier is invalid." });
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await client.query([
      "UPDATE wholesale_retailer_connection_invitations SET revoked_at = NOW()",
      "WHERE id = $1 AND wholesale_organization_id = $2 AND accepted_at IS NULL AND revoked_at IS NULL RETURNING id",
    ].join(" "), [request.params.invitationId, request.user.organization.id]);
    if (!result.rows[0]) {
      await client.query("ROLLBACK");
      return response.status(404).json({ error: "That pending retailer invitation was not found." });
    }
    await writeAudit(client, request.user.organization.id, request.user.id, "RETAILER_CONNECTION_INVITATION_REVOKED", "retailer_connection_invitation", result.rows[0].id);
    await client.query("COMMIT");
    response.status(204).end();
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally { client.release(); }
});

router.post("/retailer-invitations/:token/accept", requireBusinessType("RETAILER"), requirePermission("orders.manage"), linkAttemptLimiter, async (request, response) => {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const invitationResult = await client.query([
      "SELECT i.id, i.wholesale_organization_id, o.name AS wholesale_name",
      "FROM wholesale_retailer_connection_invitations i JOIN organizations o ON o.id = i.wholesale_organization_id",
      "WHERE i.token_hash = $1 AND i.accepted_at IS NULL AND i.revoked_at IS NULL AND i.expires_at > NOW()",
      "AND o.business_type = 'WHOLESALE' FOR UPDATE OF i",
    ].join(" "), [hashToken(request.params.token)]);
    const invitation = invitationResult.rows[0];
    if (!invitation) {
      await client.query("ROLLBACK");
      return response.status(404).json({ error: "This retailer invitation is invalid, expired, revoked, or already used." });
    }
    const retailerOrganizationId = request.user.organization.id;
    let connectionResult = await client.query([
      "INSERT INTO wholesale_retailer_connections",
      "(wholesale_organization_id, retailer_organization_id, status, invitation_id, accepted_by)",
      "VALUES ($1, $2, 'ACTIVE', $3, $4)",
      "ON CONFLICT (wholesale_organization_id, retailer_organization_id) WHERE status = 'ACTIVE' DO NOTHING RETURNING id",
    ].join(" "), [invitation.wholesale_organization_id, retailerOrganizationId, invitation.id, request.user.id]);
    const alreadyConnected = !connectionResult.rows[0];
    if (alreadyConnected) {
      connectionResult = await client.query([
        "SELECT id FROM wholesale_retailer_connections WHERE wholesale_organization_id = $1 AND retailer_organization_id = $2 AND status = 'ACTIVE'",
      ].join(" "), [invitation.wholesale_organization_id, retailerOrganizationId]);
    }
    const connectionId = connectionResult.rows[0].id;
    await client.query([
      "UPDATE wholesale_retailer_connection_invitations SET accepted_at = NOW(), accepted_by = $1, retailer_organization_id = $2 WHERE id = $3",
    ].join(" "), [request.user.id, retailerOrganizationId, invitation.id]);
    await writeAudit(client, invitation.wholesale_organization_id, request.user.id, "RETAILER_CONNECTION_ACCEPTED", "retailer_connection", connectionId, { retailerOrganizationId, retailerName: request.user.organization.name });
    await writeAudit(client, retailerOrganizationId, request.user.id, "WHOLESALE_CONNECTED", "retailer_connection", connectionId, { wholesaleOrganizationId: invitation.wholesale_organization_id, wholesaleName: invitation.wholesale_name });
    await client.query("COMMIT");
    response.status(alreadyConnected ? 200 : 201).json({ connection: { id: connectionId, wholesaleOrganizationId: invitation.wholesale_organization_id, wholesaleName: invitation.wholesale_name }, alreadyConnected });
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally { client.release(); }
});

router.get("/retailer/wholesalers", requireBusinessType("RETAILER"), requirePermission("catalog.read"), async (request, response) => {
  const result = await pool.query([
    "SELECT c.id, c.wholesale_organization_id, o.name AS wholesale_name, c.created_at,",
    "COUNT(DISTINCT p.id) FILTER (WHERE p.is_active AND EXISTS (SELECT 1 FROM wholesale_warehouse_inventory location_stock",
    "JOIN wholesale_warehouses location ON location.id = location_stock.warehouse_id AND location.organization_id = location_stock.wholesale_organization_id",
    "WHERE location_stock.wholesale_organization_id = c.wholesale_organization_id AND location_stock.manufacturer_organization_id = wi.manufacturer_organization_id",
    "AND location_stock.product_id = wi.product_id AND location.is_active = TRUE AND location_stock.on_hand_quantity > location_stock.reserved_quantity))::int AS product_count",
    "FROM wholesale_retailer_connections c JOIN organizations o ON o.id = c.wholesale_organization_id",
    "LEFT JOIN wholesale_inventory wi ON wi.wholesale_organization_id = c.wholesale_organization_id",
    "LEFT JOIN manufacturer_products p ON p.id = wi.product_id AND p.organization_id = wi.manufacturer_organization_id",
    "WHERE c.retailer_organization_id = $1 AND c.status = 'ACTIVE' AND o.business_type = 'WHOLESALE'",
    "GROUP BY c.id, o.name ORDER BY lower(o.name)",
  ].join(" "), [request.user.organization.id]);
  response.json({ wholesalers: result.rows.map((row) => ({ id: row.id, wholesaleOrganizationId: row.wholesale_organization_id, wholesaleName: row.wholesale_name, productCount: Number(row.product_count), connectedAt: row.created_at })) });
});

router.get("/retailer/wholesalers/:retailerOrganizationId/catalog", requireBusinessType("RETAILER"), requirePermission("catalog.read"), async (request, response) => {
  const retailerOrganizationId = request.user.organization.id;
  const wholesaleOrganizationId = request.params.retailerOrganizationId;
  const connection = await pool.query([
    "SELECT id FROM wholesale_retailer_connections",
    "WHERE wholesale_organization_id = $1 AND retailer_organization_id = $2 AND status = 'ACTIVE'",
  ].join(" "), [wholesaleOrganizationId, retailerOrganizationId]);
  if (!connection.rows[0]) return response.status(404).json({ error: "This Wholesale business is not connected to your Retailer workspace." });
  const result = await pool.query([
    "SELECT p.id, p.name, p.sku, p.pack_size, p.unit_of_measure, b.name AS brand_name, manufacturer.name AS manufacturer_name,",
    "SUM(wi.on_hand_quantity)::int AS on_hand_quantity, SUM(wi.reserved_quantity)::int AS reserved_quantity,",
    "SUM(wi.on_hand_quantity - wi.reserved_quantity)::int AS available_quantity",
    "FROM wholesale_warehouse_inventory wi",
    "JOIN wholesale_warehouses w ON w.id = wi.warehouse_id AND w.organization_id = wi.wholesale_organization_id AND w.is_active = TRUE",
    "JOIN manufacturer_products p ON p.id = wi.product_id AND p.organization_id = wi.manufacturer_organization_id AND p.is_active = TRUE",
    "LEFT JOIN manufacturer_brands b ON b.id = p.brand_id AND b.organization_id = p.organization_id",
    "JOIN organizations manufacturer ON manufacturer.id = wi.manufacturer_organization_id",
    "WHERE wi.wholesale_organization_id = $1 AND wi.on_hand_quantity > wi.reserved_quantity",
    "GROUP BY p.id, p.name, p.sku, p.pack_size, p.unit_of_measure, b.name, manufacturer.name",
    "ORDER BY lower(manufacturer.name), lower(b.name), lower(p.name)",
  ].join(" "), [wholesaleOrganizationId]);
  response.json({ products: result.rows.map((row) => ({
    id: row.id, name: row.name, sku: row.sku, packSize: row.pack_size, unitOfMeasure: row.unit_of_measure,
    brandName: row.brand_name || "", manufacturerName: row.manufacturer_name,
    availableQuantity: Number(row.available_quantity),
  })) });
});

router.post("/retailer/orders", requireBusinessType("RETAILER"), requirePermission("orders.manage"), async (request, response) => {
  const parsed = retailerOrderSchema.safeParse(request.body);
  if (!parsed.success) return response.status(400).json({ error: validationError(parsed) });
  const retailerOrganizationId = request.user.organization.id;
  const wholesaleOrganizationId = parsed.data.wholesaleOrganizationId;
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const connectionResult = await client.query([
      "SELECT id FROM wholesale_retailer_connections WHERE wholesale_organization_id = $1 AND retailer_organization_id = $2 AND status = 'ACTIVE' FOR SHARE",
    ].join(" "), [wholesaleOrganizationId, retailerOrganizationId]);
    const connection = connectionResult.rows[0];
    if (!connection) {
      await client.query("ROLLBACK");
      return response.status(404).json({ error: "Connect to this Wholesale business before placing an order." });
    }
    const productIds = parsed.data.lines.map((line) => line.productId);
    const productResult = await client.query([
      "SELECT p.id, p.organization_id AS manufacturer_organization_id, p.name, p.sku, p.pack_size, p.unit_of_measure,",
      "EXISTS (SELECT 1 FROM wholesale_warehouse_inventory wi JOIN wholesale_warehouses w ON w.id = wi.warehouse_id AND w.organization_id = wi.wholesale_organization_id",
      "WHERE wi.wholesale_organization_id = $1 AND wi.manufacturer_organization_id = p.organization_id AND wi.product_id = p.id AND w.is_active = TRUE AND wi.on_hand_quantity > wi.reserved_quantity) AS has_available_stock",
      "FROM manufacturer_products p WHERE p.id = ANY($2::uuid[]) AND p.is_active = TRUE",
    ].join(" "), [wholesaleOrganizationId, productIds]);
    if (productResult.rowCount !== productIds.length || productResult.rows.some((product) => !product.has_available_stock)) {
      await client.query("ROLLBACK");
      return response.status(409).json({ error: "One or more products are no longer available from this Wholesale business. Refresh its catalog and try again." });
    }
    const productsById = new Map(productResult.rows.map((product) => [product.id, product]));
    const orderNumber = makeOrderNumber();
    const orderResult = await client.query([
      "INSERT INTO wholesale_retailer_orders",
      "(order_number, wholesale_organization_id, retailer_organization_id, connection_id, recipient_name, delivery_address_line1, delivery_address_line2, delivery_city, delivery_state, delivery_postal_code, delivery_phone, note, created_by)",
      "VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13) RETURNING id, created_at",
    ].join(" "), [orderNumber, wholesaleOrganizationId, retailerOrganizationId, connection.id, parsed.data.recipientName, parsed.data.deliveryAddressLine1, parsed.data.deliveryAddressLine2, parsed.data.deliveryCity, parsed.data.deliveryState, parsed.data.deliveryPostalCode, parsed.data.deliveryPhone, parsed.data.note, request.user.id]);
    const order = orderResult.rows[0];
    for (const requested of parsed.data.lines) {
      const product = productsById.get(requested.productId);
      await client.query([
        "INSERT INTO wholesale_retailer_order_lines",
        "(order_id, wholesale_organization_id, retailer_organization_id, manufacturer_organization_id, product_id, product_name, sku, pack_size, unit_of_measure, requested_quantity)",
        "VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)",
      ].join(" "), [order.id, wholesaleOrganizationId, retailerOrganizationId, product.manufacturer_organization_id, product.id, product.name, product.sku, product.pack_size, product.unit_of_measure, requested.quantity]);
    }
    await insertOrderEvent(client, { orderId: order.id, wholesaleOrganizationId, retailerOrganizationId, actorUserId: request.user.id, status: "SUBMITTED", note: parsed.data.note });
    await writeAudit(client, retailerOrganizationId, request.user.id, "RETAILER_ORDER_SUBMITTED", "wholesale_retailer_order", order.id, { orderNumber, wholesaleOrganizationId, lineCount: parsed.data.lines.length });
    await writeAudit(client, wholesaleOrganizationId, request.user.id, "RETAILER_ORDER_RECEIVED", "wholesale_retailer_order", order.id, { orderNumber, retailerOrganizationId, lineCount: parsed.data.lines.length });
    await client.query("COMMIT");
    response.status(201).json({ order: { id: order.id, orderNumber, status: "SUBMITTED", createdAt: order.created_at } });
  } catch (error) {
    await client.query("ROLLBACK");
    if (error.code === "23505") return response.status(409).json({ error: "Could not create a unique order reference. Please submit again." });
    throw error;
  } finally { client.release(); }
});

router.get("/retailer/orders", requireBusinessType("RETAILER"), requirePermission("orders.read"), async (request, response) => {
  response.json({ orders: await listOrders("retailer_organization_id", request.user.organization.id) });
});

router.get("/wholesale/retailer-orders", requireBusinessType("WHOLESALE"), requirePermission("retailer_orders.read"), async (request, response) => {
  response.json({ orders: await listOrders("wholesale_organization_id", request.user.organization.id) });
});

router.get("/retailer/orders/:orderId", requireBusinessType("RETAILER"), requirePermission("orders.read"), async (request, response) => {
  const order = await loadOrder(request.params.orderId, "retailer_organization_id", request.user.organization.id);
  if (!order) return response.status(404).json({ error: "That order was not found in your workspace." });
  response.json({ order });
});

router.get("/wholesale/retailer-orders/:orderId", requireBusinessType("WHOLESALE"), requirePermission("retailer_orders.read"), async (request, response) => {
  const order = await loadOrder(request.params.orderId, "wholesale_organization_id", request.user.organization.id);
  if (!order) return response.status(404).json({ error: "That order was not found in your workspace." });
  response.json({ order });
});

router.patch("/wholesale/retailer-orders/:orderId/response", requireBusinessType("WHOLESALE"), requirePermission("retailer_orders.manage"), async (request, response) => {
  const parsed = retailerOrderResponseSchema.safeParse(request.body);
  if (!parsed.success) return response.status(400).json({ error: validationError(parsed) });
  const wholesaleOrganizationId = request.user.organization.id;
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const orderResult = await client.query([
      "SELECT id, order_number, retailer_organization_id, status FROM wholesale_retailer_orders",
      "WHERE id = $1 AND wholesale_organization_id = $2 FOR UPDATE",
    ].join(" "), [request.params.orderId, wholesaleOrganizationId]);
    const order = orderResult.rows[0];
    if (!order) {
      await client.query("ROLLBACK");
      return response.status(404).json({ error: "That retailer order was not found in your workspace." });
    }
    if (order.status !== "SUBMITTED") {
      await client.query("ROLLBACK");
      return response.status(409).json({ error: "Only a submitted retailer order can be reviewed." });
    }
    const linesResult = await client.query([
      "SELECT id, manufacturer_organization_id, product_id, product_name, unit_of_measure, requested_quantity",
      "FROM wholesale_retailer_order_lines WHERE order_id = $1 ORDER BY product_id FOR UPDATE",
    ].join(" "), [order.id]);
    if (linesResult.rowCount !== parsed.data.lines.length) {
      await client.query("ROLLBACK");
      return response.status(400).json({ error: "Include an accepted quantity for every order product." });
    }
    const responseByLine = new Map(parsed.data.lines.map((line) => [line.lineId, line.acceptedQuantity]));
    if (linesResult.rows.some((line) => !responseByLine.has(line.id))) {
      await client.query("ROLLBACK");
      return response.status(400).json({ error: "Include an accepted quantity for every order product." });
    }
    let warehouse = null;
    if (parsed.data.decision === "ACCEPT") {
      if (linesResult.rows.every((line) => Number(responseByLine.get(line.id)) === 0)) {
        await client.query("ROLLBACK");
        return response.status(400).json({ error: "Enter at least one accepted quantity, or reject the order." });
      }
      const warehouseResult = await client.query([
        "SELECT id, name, is_active FROM wholesale_warehouses WHERE id = $1 AND organization_id = $2 FOR UPDATE",
      ].join(" "), [parsed.data.warehouseId, wholesaleOrganizationId]);
      warehouse = warehouseResult.rows[0];
      if (!warehouse || !warehouse.is_active) {
        await client.query("ROLLBACK");
        return response.status(409).json({ error: "Choose an active warehouse for this order." });
      }
      const productIds = linesResult.rows.map((line) => line.product_id);
      const inventoryResult = await client.query([
        "SELECT manufacturer_organization_id, product_id, on_hand_quantity, reserved_quantity",
        "FROM wholesale_warehouse_inventory WHERE wholesale_organization_id = $1 AND warehouse_id = $2 AND product_id = ANY($3::uuid[])",
        "ORDER BY product_id FOR UPDATE",
      ].join(" "), [wholesaleOrganizationId, warehouse.id, productIds]);
      const inventoryByProduct = new Map(inventoryResult.rows.map((item) => [item.product_id, item]));
      for (const line of linesResult.rows) {
        const accepted = Number(responseByLine.get(line.id));
        if (accepted > Number(line.requested_quantity)) {
          await client.query("ROLLBACK");
          return response.status(400).json({ error: "An accepted quantity cannot exceed the quantity requested." });
        }
        if (!accepted) continue;
        const stock = inventoryByProduct.get(line.product_id);
        const available = stock ? Number(stock.on_hand_quantity) - Number(stock.reserved_quantity) : 0;
        if (!stock || stock.manufacturer_organization_id !== line.manufacturer_organization_id || accepted > available) {
          await client.query("ROLLBACK");
          return response.status(409).json({ error: line.product_name + " has only " + Math.max(0, available) + " available in " + warehouse.name + ". Reduce the accepted quantity or choose another warehouse." });
        }
      }
    }
    for (const line of linesResult.rows) {
      const accepted = parsed.data.decision === "REJECT" ? 0 : Number(responseByLine.get(line.id));
      await client.query("UPDATE wholesale_retailer_order_lines SET accepted_quantity = $1 WHERE id = $2", [accepted, line.id]);
      if (!accepted) continue;
      const inventoryResult = await client.query([
        "UPDATE wholesale_warehouse_inventory SET reserved_quantity = reserved_quantity + $1, updated_at = NOW()",
        "WHERE wholesale_organization_id = $2 AND warehouse_id = $3 AND manufacturer_organization_id = $4 AND product_id = $5",
        "RETURNING on_hand_quantity, reserved_quantity",
      ].join(" "), [accepted, wholesaleOrganizationId, warehouse.id, line.manufacturer_organization_id, line.product_id]);
      const inventory = inventoryResult.rows[0];
      await client.query([
        "INSERT INTO wholesale_retailer_inventory_movements",
        "(wholesale_organization_id, retailer_organization_id, warehouse_id, manufacturer_organization_id, product_id, order_id, order_line_id, actor_user_id, movement_type, quantity, on_hand_before, on_hand_after, reserved_before, reserved_after, unit_of_measure, note)",
        "VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'RESERVE', $9, $10, $10, $11, $12, $13, $14)",
      ].join(" "), [wholesaleOrganizationId, order.retailer_organization_id, warehouse.id, line.manufacturer_organization_id, line.product_id, order.id, line.id, request.user.id, accepted, inventory.on_hand_quantity, Number(inventory.reserved_quantity) - accepted, inventory.reserved_quantity, line.unit_of_measure, parsed.data.responseNote]);
    }
    const requestedTotal = linesResult.rows.reduce((sum, line) => sum + Number(line.requested_quantity), 0);
    const acceptedTotal = parsed.data.decision === "REJECT" ? 0 : [...responseByLine.values()].reduce((sum, quantity) => sum + Number(quantity), 0);
    const status = parsed.data.decision === "REJECT" ? "REJECTED" : acceptedTotal === requestedTotal ? "ACCEPTED" : "PARTIALLY_ACCEPTED";
    await client.query([
      "UPDATE wholesale_retailer_orders SET status = $1, warehouse_id = $2, response_note = $3, reviewed_by = $4, reviewed_at = NOW(), updated_at = NOW()",
      "WHERE id = $5 AND wholesale_organization_id = $6",
    ].join(" "), [status, warehouse?.id || null, parsed.data.responseNote, request.user.id, order.id, wholesaleOrganizationId]);
    await insertOrderEvent(client, { orderId: order.id, wholesaleOrganizationId, retailerOrganizationId: order.retailer_organization_id, actorUserId: request.user.id, status, note: parsed.data.responseNote || (warehouse ? "Stock reserved at " + warehouse.name + "." : "Order declined by Wholesale." ) });
    const details = { orderNumber: order.order_number, status, warehouse: warehouse?.name || null, acceptedQuantity: acceptedTotal };
    await writeAudit(client, wholesaleOrganizationId, request.user.id, "RETAILER_ORDER_REVIEWED", "wholesale_retailer_order", order.id, details);
    await writeAudit(client, order.retailer_organization_id, request.user.id, "RETAILER_ORDER_RESPONSE_RECEIVED", "wholesale_retailer_order", order.id, details);
    await client.query("COMMIT");
    response.json({ order: { id: order.id, orderNumber: order.order_number, status, warehouseName: warehouse?.name || null } });
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally { client.release(); }
});

router.post("/wholesale/retailer-orders/:orderId/shipment", requireBusinessType("WHOLESALE"), requirePermission("retailer_orders.fulfill"), async (request, response) => {
  const parsed = retailerShipmentSchema.safeParse(request.body);
  if (!parsed.success) return response.status(400).json({ error: validationError(parsed) });
  const wholesaleOrganizationId = request.user.organization.id;
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const orderResult = await client.query([
      "SELECT id, order_number, retailer_organization_id, warehouse_id, status FROM wholesale_retailer_orders",
      "WHERE id = $1 AND wholesale_organization_id = $2 FOR UPDATE",
    ].join(" "), [request.params.orderId, wholesaleOrganizationId]);
    const order = orderResult.rows[0];
    if (!order) {
      await client.query("ROLLBACK");
      return response.status(404).json({ error: "That retailer order was not found in your workspace." });
    }
    if (!["ACCEPTED", "PARTIALLY_ACCEPTED"].includes(order.status) || !order.warehouse_id) {
      await client.query("ROLLBACK");
      return response.status(409).json({ error: "Only an accepted order can be prepared for dispatch." });
    }
    const existing = await client.query("SELECT id FROM wholesale_retailer_shipments WHERE order_id = $1", [order.id]);
    if (existing.rows[0]) {
      await client.query("ROLLBACK");
      return response.status(409).json({ error: "A shipment has already been prepared for this order." });
    }
    const warehouseResult = await client.query("SELECT name, is_active FROM wholesale_warehouses WHERE id = $1 AND organization_id = $2 FOR UPDATE", [order.warehouse_id, wholesaleOrganizationId]);
    const warehouse = warehouseResult.rows[0];
    if (!warehouse?.is_active) {
      await client.query("ROLLBACK");
      return response.status(409).json({ error: "The order warehouse is no longer active." });
    }
    const linesResult = await client.query([
      "SELECT id, manufacturer_organization_id, product_id, product_name, sku, unit_of_measure, accepted_quantity, dispatched_quantity",
      "FROM wholesale_retailer_order_lines WHERE order_id = $1 AND accepted_quantity > dispatched_quantity ORDER BY product_id FOR UPDATE",
    ].join(" "), [order.id]);
    if (!linesResult.rowCount) {
      await client.query("ROLLBACK");
      return response.status(409).json({ error: "This order has no accepted quantities left to ship." });
    }
    const shipmentNumber = makeShipmentNumber();
    const shipmentResult = await client.query([
      "INSERT INTO wholesale_retailer_shipments",
      "(shipment_number, order_id, wholesale_organization_id, retailer_organization_id, warehouse_id, transporter_name, tracking_reference, estimated_delivery_date, note, created_by)",
      "VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id, status, created_at",
    ].join(" "), [shipmentNumber, order.id, wholesaleOrganizationId, order.retailer_organization_id, order.warehouse_id, parsed.data.transporterName, parsed.data.trackingReference, parsed.data.estimatedDeliveryDate || null, parsed.data.note, request.user.id]);
    const shipment = shipmentResult.rows[0];
    for (const line of linesResult.rows) {
      const quantity = Number(line.accepted_quantity) - Number(line.dispatched_quantity);
      await client.query([
        "INSERT INTO wholesale_retailer_shipment_lines",
        "(shipment_id, order_id, wholesale_organization_id, retailer_organization_id, order_line_id, manufacturer_organization_id, product_id, product_name, sku, unit_of_measure, quantity)",
        "VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)",
      ].join(" "), [shipment.id, order.id, wholesaleOrganizationId, order.retailer_organization_id, line.id, line.manufacturer_organization_id, line.product_id, line.product_name, line.sku, line.unit_of_measure, quantity]);
    }
    await client.query("UPDATE wholesale_retailer_orders SET status = 'PREPARING', updated_at = NOW() WHERE id = $1", [order.id]);
    await insertShipmentEvent(client, { shipmentId: shipment.id, organizationId: wholesaleOrganizationId, actorUserId: request.user.id, eventType: "PREPARED", status: "PREPARING", note: parsed.data.note });
    const details = { orderNumber: order.order_number, shipmentNumber, warehouse: warehouse.name, lineCount: linesResult.rowCount };
    await writeAudit(client, wholesaleOrganizationId, request.user.id, "RETAILER_SHIPMENT_PREPARED", "wholesale_retailer_shipment", shipment.id, details);
    await writeAudit(client, order.retailer_organization_id, request.user.id, "RETAILER_SHIPMENT_PREPARED", "wholesale_retailer_shipment", shipment.id, details);
    await client.query("COMMIT");
    response.status(201).json({ shipment: { id: shipment.id, shipmentNumber, status: shipment.status, orderId: order.id, createdAt: shipment.created_at } });
  } catch (error) {
    await client.query("ROLLBACK");
    if (error.code === "23505") return response.status(409).json({ error: "A shipment already exists for this order." });
    throw error;
  } finally { client.release(); }
});

router.post("/wholesale/retailer-shipments/:shipmentId/dispatch", requireBusinessType("WHOLESALE"), requirePermission("retailer_orders.fulfill"), async (request, response) => {
  const wholesaleOrganizationId = request.user.organization.id;
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const shipmentResult = await client.query([
      "SELECT s.id, s.shipment_number, s.order_id, s.retailer_organization_id, s.warehouse_id, s.status, o.order_number",
      "FROM wholesale_retailer_shipments s JOIN wholesale_retailer_orders o ON o.id = s.order_id",
      "WHERE s.id = $1 AND s.wholesale_organization_id = $2 FOR UPDATE OF s, o",
    ].join(" "), [request.params.shipmentId, wholesaleOrganizationId]);
    const shipment = shipmentResult.rows[0];
    if (!shipment) {
      await client.query("ROLLBACK");
      return response.status(404).json({ error: "That shipment was not found in your workspace." });
    }
    if (shipment.status !== "PREPARING") {
      await client.query("ROLLBACK");
      return response.status(409).json({ error: "Only a shipment being prepared can be dispatched." });
    }
    const shipmentProducts = await client.query("SELECT product_id FROM wholesale_retailer_shipment_lines WHERE shipment_id = $1 ORDER BY product_id", [shipment.id]);
    const aggregateRows = await client.query([
      "SELECT product_id FROM wholesale_inventory WHERE wholesale_organization_id = $1 AND product_id = ANY($2::uuid[]) ORDER BY product_id FOR UPDATE",
    ].join(" "), [wholesaleOrganizationId, shipmentProducts.rows.map((line) => line.product_id)]);
    if (!shipmentProducts.rowCount || aggregateRows.rowCount !== shipmentProducts.rowCount) {
      await client.query("ROLLBACK");
      return response.status(409).json({ error: "One or more products no longer have a Wholesale inventory balance." });
    }
    const linesResult = await client.query([
      "SELECT sl.order_line_id, sl.manufacturer_organization_id, sl.product_id, sl.product_name, sl.unit_of_measure, sl.quantity,",
      "l.dispatched_quantity, wi.on_hand_quantity, wi.reserved_quantity",
      "FROM wholesale_retailer_shipment_lines sl",
      "JOIN wholesale_retailer_order_lines l ON l.id = sl.order_line_id AND l.order_id = sl.order_id",
      "JOIN wholesale_warehouse_inventory wi ON wi.wholesale_organization_id = sl.wholesale_organization_id AND wi.warehouse_id = $2 AND wi.manufacturer_organization_id = sl.manufacturer_organization_id AND wi.product_id = sl.product_id",
      "WHERE sl.shipment_id = $1 ORDER BY sl.product_id FOR UPDATE OF l, wi",
    ].join(" "), [shipment.id, shipment.warehouse_id]);
    if (!linesResult.rowCount) {
      await client.query("ROLLBACK");
      return response.status(409).json({ error: "This shipment has no reservable products." });
    }
    for (const line of linesResult.rows) {
      if (Number(line.quantity) > Number(line.on_hand_quantity) || Number(line.quantity) > Number(line.reserved_quantity)) {
        await client.query("ROLLBACK");
        return response.status(409).json({ error: line.product_name + " no longer has enough on-hand reserved stock to dispatch." });
      }
    }
    for (const line of linesResult.rows) {
      const onHandBefore = Number(line.on_hand_quantity);
      const reservedBefore = Number(line.reserved_quantity);
      const onHandAfter = onHandBefore - Number(line.quantity);
      const reservedAfter = reservedBefore - Number(line.quantity);
      await client.query([
        "UPDATE wholesale_warehouse_inventory SET on_hand_quantity = $1, reserved_quantity = $2, updated_at = NOW()",
        "WHERE wholesale_organization_id = $3 AND warehouse_id = $4 AND manufacturer_organization_id = $5 AND product_id = $6",
      ].join(" "), [onHandAfter, reservedAfter, wholesaleOrganizationId, shipment.warehouse_id, line.manufacturer_organization_id, line.product_id]);
      const aggregateResult = await client.query([
        "UPDATE wholesale_inventory SET on_hand_quantity = on_hand_quantity - $1, updated_at = NOW()",
        "WHERE wholesale_organization_id = $2 AND manufacturer_organization_id = $3 AND product_id = $4 AND on_hand_quantity >= $1",
        "RETURNING on_hand_quantity",
      ].join(" "), [line.quantity, wholesaleOrganizationId, line.manufacturer_organization_id, line.product_id]);
      if (!aggregateResult.rows[0]) {
        await client.query("ROLLBACK");
        return response.status(409).json({ error: line.product_name + " no longer has enough total Wholesale stock to dispatch." });
      }
      await client.query("UPDATE wholesale_retailer_order_lines SET dispatched_quantity = dispatched_quantity + $1 WHERE id = $2", [line.quantity, line.order_line_id]);
      await client.query([
        "INSERT INTO wholesale_retailer_inventory_movements",
        "(wholesale_organization_id, retailer_organization_id, warehouse_id, manufacturer_organization_id, product_id, order_id, order_line_id, shipment_id, shipment_line_id, actor_user_id, movement_type, quantity, on_hand_before, on_hand_after, reserved_before, reserved_after, unit_of_measure, note)",
        "VALUES ($1, $2, $3, $4, $5, $6, $7, $8, (SELECT id FROM wholesale_retailer_shipment_lines WHERE shipment_id = $8 AND order_line_id = $7), $9, 'DISPATCH', $10, $11, $12, $13, $14, $15, $16)",
      ].join(" "), [wholesaleOrganizationId, shipment.retailer_organization_id, shipment.warehouse_id, line.manufacturer_organization_id, line.product_id, shipment.order_id, line.order_line_id, shipment.id, request.user.id, line.quantity, onHandBefore, onHandAfter, reservedBefore, reservedAfter, line.unit_of_measure, "Retailer shipment " + shipment.shipment_number + " dispatched"]);
    }
    await client.query("UPDATE wholesale_retailer_shipments SET status = 'DISPATCHED', dispatched_by = $1, dispatched_at = NOW(), updated_at = NOW() WHERE id = $2", [request.user.id, shipment.id]);
    await client.query("UPDATE wholesale_retailer_orders SET status = 'DISPATCHED', updated_at = NOW() WHERE id = $1", [shipment.order_id]);
    await insertShipmentEvent(client, { shipmentId: shipment.id, organizationId: wholesaleOrganizationId, actorUserId: request.user.id, eventType: "DISPATCHED", status: "DISPATCHED", note: "Dispatched from warehouse. Shipped stock was deducted and its reservation was released." });
    const details = { orderNumber: shipment.order_number, shipmentNumber: shipment.shipment_number, lineCount: linesResult.rowCount };
    await writeAudit(client, wholesaleOrganizationId, request.user.id, "RETAILER_SHIPMENT_DISPATCHED", "wholesale_retailer_shipment", shipment.id, details);
    await writeAudit(client, shipment.retailer_organization_id, request.user.id, "RETAILER_SHIPMENT_DISPATCHED", "wholesale_retailer_shipment", shipment.id, details);
    await client.query("COMMIT");
    response.json({ shipment: await loadShipment(shipment.id, "wholesale_organization_id", wholesaleOrganizationId) });
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally { client.release(); }
});

router.patch("/wholesale/retailer-shipments/:shipmentId/status", requireBusinessType("WHOLESALE"), requirePermission("retailer_orders.fulfill"), async (request, response) => {
  const parsed = retailerShipmentStatusSchema.safeParse(request.body);
  if (!parsed.success) return response.status(400).json({ error: validationError(parsed) });
  const wholesaleOrganizationId = request.user.organization.id;
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await client.query([
      "SELECT id, order_id, retailer_organization_id, status, shipment_number FROM wholesale_retailer_shipments",
      "WHERE id = $1 AND wholesale_organization_id = $2 FOR UPDATE",
    ].join(" "), [request.params.shipmentId, wholesaleOrganizationId]);
    const shipment = result.rows[0];
    if (!shipment) {
      await client.query("ROLLBACK");
      return response.status(404).json({ error: "That shipment was not found in your workspace." });
    }
    const valid = (shipment.status === "DISPATCHED" && parsed.data.status === "IN_TRANSIT")
      || (shipment.status === "IN_TRANSIT" && parsed.data.status === "DELIVERED");
    if (!valid) {
      await client.query("ROLLBACK");
      return response.status(409).json({ error: "Shipment status moves from Dispatched to In transit, then to Delivered." });
    }
    await client.query([
      "UPDATE wholesale_retailer_shipments SET status = $1, delivered_at = CASE WHEN $1 = 'DELIVERED' THEN NOW() ELSE NULL END, updated_at = NOW() WHERE id = $2",
    ].join(" "), [parsed.data.status, shipment.id]);
    await client.query("UPDATE wholesale_retailer_orders SET status = $1, updated_at = NOW() WHERE id = $2", [parsed.data.status, shipment.order_id]);
    await insertShipmentEvent(client, { shipmentId: shipment.id, organizationId: wholesaleOrganizationId, actorUserId: request.user.id, eventType: parsed.data.status, status: parsed.data.status, note: parsed.data.note, location: parsed.data.location });
    const details = { shipmentNumber: shipment.shipment_number, status: parsed.data.status, location: parsed.data.location };
    await writeAudit(client, wholesaleOrganizationId, request.user.id, "RETAILER_SHIPMENT_STATUS_UPDATED", "wholesale_retailer_shipment", shipment.id, details);
    await writeAudit(client, shipment.retailer_organization_id, request.user.id, "RETAILER_SHIPMENT_STATUS_UPDATED", "wholesale_retailer_shipment", shipment.id, details);
    await client.query("COMMIT");
    response.json({ shipment: await loadShipment(shipment.id, "wholesale_organization_id", wholesaleOrganizationId) });
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally { client.release(); }
});

router.post("/retailer/shipments/:shipmentId/receipt", requireBusinessType("RETAILER"), requirePermission("orders.manage"), async (request, response) => {
  const parsed = retailerShipmentReceiptSchema.safeParse(request.body || {});
  if (!parsed.success) return response.status(400).json({ error: validationError(parsed) });
  const retailerOrganizationId = request.user.organization.id;
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await client.query([
      "SELECT id, order_id, wholesale_organization_id, status, shipment_number FROM wholesale_retailer_shipments",
      "WHERE id = $1 AND retailer_organization_id = $2 FOR UPDATE",
    ].join(" "), [request.params.shipmentId, retailerOrganizationId]);
    const shipment = result.rows[0];
    if (!shipment) {
      await client.query("ROLLBACK");
      return response.status(404).json({ error: "That shipment was not found in your Retailer workspace." });
    }
    if (shipment.status !== "DELIVERED") {
      await client.query("ROLLBACK");
      return response.status(409).json({ error: "Confirm receipt after Wholesale marks this shipment delivered." });
    }
    await client.query("UPDATE wholesale_retailer_shipments SET status = 'RECEIVED', received_at = NOW(), updated_at = NOW() WHERE id = $1", [shipment.id]);
    await client.query("UPDATE wholesale_retailer_orders SET status = 'RECEIVED', updated_at = NOW() WHERE id = $1", [shipment.order_id]);
    await insertShipmentEvent(client, { shipmentId: shipment.id, organizationId: retailerOrganizationId, actorUserId: request.user.id, eventType: "RECEIVED", status: "RECEIVED", note: parsed.data.note || "Retailer confirmed receipt." });
    const details = { shipmentNumber: shipment.shipment_number, note: parsed.data.note };
    await writeAudit(client, retailerOrganizationId, request.user.id, "RETAILER_CONFIRMED_SHIPMENT_RECEIPT", "wholesale_retailer_shipment", shipment.id, details);
    await writeAudit(client, shipment.wholesale_organization_id, request.user.id, "RETAILER_CONFIRMED_SHIPMENT_RECEIPT", "wholesale_retailer_shipment", shipment.id, details);
    await client.query("COMMIT");
    response.json({ shipment: await loadShipment(shipment.id, "retailer_organization_id", retailerOrganizationId) });
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally { client.release(); }
});

export default router;
