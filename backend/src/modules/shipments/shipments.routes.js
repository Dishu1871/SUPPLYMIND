import { randomBytes } from "node:crypto";
import { Router } from "express";
import { requireAuth } from "../../auth/session.js";
import { requirePermission } from "../../auth/permissions.js";
import { pool } from "../../db/pool.js";
import { createShipmentSchema, shipmentReceiptSchema, shipmentStatusSchema } from "./shipments.schemas.js";

const router = Router();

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

function makeShipmentNumber() {
  const date = new Date().toISOString().slice(0, 10).replaceAll("-", "");
  return "SHP-" + date + "-" + randomBytes(4).toString("hex").toUpperCase();
}

function mapShipmentSummary(row, businessType) {
  return {
    id: row.id,
    shipmentNumber: row.shipment_number,
    purchaseOrderId: row.purchase_order_id,
    poNumber: row.po_number,
    status: row.status,
    ...(businessType === "MANUFACTURER" ? { wholesaleName: row.counterpart_name } : { manufacturerName: row.counterpart_name }),
    transporterName: row.transporter_name,
    trackingReference: row.tracking_reference,
    estimatedDeliveryDate: row.estimated_delivery_date,
    lineCount: row.line_count,
    totalQuantity: row.total_quantity,
    receivedQuantity: row.received_quantity,
    createdAt: row.created_at,
    dispatchedAt: row.dispatched_at,
    deliveredAt: row.delivered_at,
    receivedAt: row.received_at,
  };
}

async function insertEvent(client, { shipmentId, organizationId, actorUserId, eventType, status, note = "", location = "" }) {
  await client.query([
    "INSERT INTO manufacturer_shipment_events",
    "(shipment_id, organization_id, actor_user_id, event_type, status, note, location)",
    "VALUES ($1, $2, $3, $4, $5, $6, $7)",
  ].join(" "), [shipmentId, organizationId, actorUserId, eventType, status, note, location]);
}

async function insertAudit(client, { organizationId, actorUserId, action, shipmentId, details }) {
  await client.query([
    "INSERT INTO audit_events (organization_id, actor_user_id, action, entity_type, entity_id, details)",
    "VALUES ($1, $2, $3, 'manufacturer_shipment', $4, $5::jsonb)",
  ].join(" "), [organizationId, actorUserId, action, shipmentId, JSON.stringify(details)]);
}

async function listShipments(organizationColumn, organizationId, businessType) {
  const counterpartColumn = businessType === "MANUFACTURER" ? "wholesale_organization_id" : "manufacturer_organization_id";
  const result = await pool.query([
    "SELECT s.id, s.shipment_number, s.purchase_order_id, s.status, s.transporter_name, s.tracking_reference,",
    "s.estimated_delivery_date, s.created_at, s.dispatched_at, s.delivered_at, s.received_at,",
    "o.po_number, counterpart.name AS counterpart_name, COUNT(sl.id)::int AS line_count,",
    "COALESCE(SUM(sl.quantity), 0)::int AS total_quantity, COALESCE(SUM(sl.received_quantity), 0)::int AS received_quantity",
    "FROM manufacturer_shipments s",
    "JOIN wholesale_purchase_orders o ON o.id = s.purchase_order_id",
    "JOIN organizations counterpart ON counterpart.id = s." + counterpartColumn,
    "LEFT JOIN manufacturer_shipment_lines sl ON sl.shipment_id = s.id",
    "WHERE s." + organizationColumn + " = $1",
    "GROUP BY s.id, o.po_number, counterpart.name",
    "ORDER BY s.created_at DESC LIMIT 100",
  ].join(" "), [organizationId]);
  return result.rows.map((row) => mapShipmentSummary(row, businessType));
}

async function getShipment(shipmentId, organizationColumn, organizationId) {
  const counterpartColumn = organizationColumn === "manufacturer_organization_id"
    ? "wholesale_organization_id" : "manufacturer_organization_id";
  const shipmentResult = await pool.query([
    "SELECT s.id, s.shipment_number, s.purchase_order_id, s.manufacturer_organization_id, s.wholesale_organization_id,",
    "s.status, s.transporter_name, s.tracking_reference, s.estimated_delivery_date, s.note, s.created_at,",
    "s.dispatched_at, s.delivered_at, s.received_at, o.po_number, counterpart.name AS counterpart_name",
    "FROM manufacturer_shipments s",
    "JOIN wholesale_purchase_orders o ON o.id = s.purchase_order_id",
    "JOIN organizations counterpart ON counterpart.id = s." + counterpartColumn,
    "WHERE s.id = $1 AND s." + organizationColumn + " = $2",
  ].join(" "), [shipmentId, organizationId]);
  const row = shipmentResult.rows[0];
  if (!row) return null;

  const [lineResult, eventResult] = await Promise.all([
    pool.query([
      "SELECT id, purchase_order_line_id, product_id, product_name, sku, pack_size, unit_of_measure, quantity, received_quantity",
      "FROM manufacturer_shipment_lines WHERE shipment_id = $1 ORDER BY created_at, id",
    ].join(" "), [shipmentId]),
    pool.query([
      "SELECT e.id, e.event_type, e.status, e.note, e.location, e.created_at, COALESCE(u.full_name, 'Team member') AS actor_name",
      "FROM manufacturer_shipment_events e LEFT JOIN users u ON u.id = e.actor_user_id",
      "WHERE e.shipment_id = $1 ORDER BY e.created_at, e.id",
    ].join(" "), [shipmentId]),
  ]);

  return {
    id: row.id,
    shipmentNumber: row.shipment_number,
    purchaseOrderId: row.purchase_order_id,
    poNumber: row.po_number,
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
    lines: lineResult.rows.map((line) => ({
      id: line.id,
      purchaseOrderLineId: line.purchase_order_line_id,
      productId: line.product_id,
      productName: line.product_name,
      sku: line.sku,
      packSize: line.pack_size,
      unitOfMeasure: line.unit_of_measure,
      quantity: line.quantity,
      receivedQuantity: line.received_quantity,
      remainingReceiptQuantity: line.quantity - line.received_quantity,
    })),
    events: eventResult.rows.map((event) => ({
      id: event.id,
      eventType: event.event_type,
      status: event.status,
      note: event.note,
      location: event.location,
      actorName: event.actor_name,
      createdAt: event.created_at,
    })),
  };
}

router.param("purchaseOrderId", validateUuidParam);
router.param("shipmentId", validateUuidParam);
router.use(requireAuth);

router.get("/manufacturer/shipments", requireBusinessType("MANUFACTURER"), requirePermission("shipments.read"), async (request, response) => {
  response.json({ shipments: await listShipments("manufacturer_organization_id", request.user.organization.id, "MANUFACTURER") });
});

router.get("/wholesale/shipments", requireBusinessType("WHOLESALE"), requirePermission("shipments.read"), async (request, response) => {
  response.json({ shipments: await listShipments("wholesale_organization_id", request.user.organization.id, "WHOLESALE") });
});

router.get("/manufacturer/shipments/:shipmentId", requireBusinessType("MANUFACTURER"), requirePermission("shipments.read"), async (request, response) => {
  const shipment = await getShipment(request.params.shipmentId, "manufacturer_organization_id", request.user.organization.id);
  if (!shipment) return response.status(404).json({ error: "That shipment was not found in your workspace." });
  response.json({ shipment });
});

router.get("/wholesale/shipments/:shipmentId", requireBusinessType("WHOLESALE"), requirePermission("shipments.read"), async (request, response) => {
  const shipment = await getShipment(request.params.shipmentId, "wholesale_organization_id", request.user.organization.id);
  if (!shipment) return response.status(404).json({ error: "That shipment was not found in your workspace." });
  response.json({ shipment });
});

router.get("/wholesale/inventory", requireBusinessType("WHOLESALE"), requirePermission("inventory.read"), async (request, response) => {
  const organizationId = request.user.organization.id;
  const [unassignedResult, warehouseResult] = await Promise.all([
    pool.query([
      "SELECT i.manufacturer_organization_id, m.name AS manufacturer_name, i.product_id, i.product_name, i.sku,",
      "i.pack_size, i.unit_of_measure, (i.on_hand_quantity - COALESCE(allocated.quantity, 0))::int AS on_hand_quantity,",
      "i.updated_at, b.name AS brand_name",
      "FROM wholesale_inventory i",
      "JOIN organizations m ON m.id = i.manufacturer_organization_id",
      "LEFT JOIN manufacturer_products p ON p.id = i.product_id AND p.organization_id = i.manufacturer_organization_id",
      "LEFT JOIN manufacturer_brands b ON b.id = p.brand_id AND b.organization_id = p.organization_id",
      "LEFT JOIN LATERAL (SELECT SUM(wi.on_hand_quantity) AS quantity FROM wholesale_warehouse_inventory wi",
      "WHERE wi.wholesale_organization_id = i.wholesale_organization_id AND wi.manufacturer_organization_id = i.manufacturer_organization_id AND wi.product_id = i.product_id) allocated ON TRUE",
      "WHERE i.wholesale_organization_id = $1 AND i.on_hand_quantity > COALESCE(allocated.quantity, 0)",
      "ORDER BY lower(i.product_name), lower(m.name)",
    ].join(" "), [organizationId]),
    pool.query([
      "SELECT wi.manufacturer_organization_id, m.name AS manufacturer_name, wi.product_id, i.product_name, i.sku,",
      "i.pack_size, i.unit_of_measure, wi.on_hand_quantity, wi.reserved_quantity, (wi.on_hand_quantity - wi.reserved_quantity)::int AS available_quantity, wi.updated_at, b.name AS brand_name,",
      "w.id AS warehouse_id, w.name AS warehouse_name, w.city AS warehouse_city",
      "FROM wholesale_warehouse_inventory wi",
      "JOIN wholesale_inventory i ON i.wholesale_organization_id = wi.wholesale_organization_id AND i.manufacturer_organization_id = wi.manufacturer_organization_id AND i.product_id = wi.product_id",
      "JOIN wholesale_warehouses w ON w.id = wi.warehouse_id AND w.organization_id = wi.wholesale_organization_id",
      "JOIN organizations m ON m.id = wi.manufacturer_organization_id",
      "LEFT JOIN manufacturer_products p ON p.id = wi.product_id AND p.organization_id = wi.manufacturer_organization_id",
      "LEFT JOIN manufacturer_brands b ON b.id = p.brand_id AND b.organization_id = p.organization_id",
      "WHERE wi.wholesale_organization_id = $1 AND wi.on_hand_quantity > 0",
      "ORDER BY lower(i.product_name), lower(m.name), lower(w.name)",
    ].join(" "), [organizationId]),
  ]);
  const mapProduct = (row, warehouseId = null, warehouseName = "Unassigned stock", warehouseCity = "") => ({
    manufacturerOrganizationId: row.manufacturer_organization_id,
    manufacturerName: row.manufacturer_name,
    productId: row.product_id,
    productName: row.product_name,
    brandName: row.brand_name || "",
    sku: row.sku,
    packSize: row.pack_size,
    unitOfMeasure: row.unit_of_measure,
    onHandQuantity: row.on_hand_quantity,
    reservedQuantity: Number(row.reserved_quantity || 0),
    availableQuantity: Number(row.available_quantity ?? row.on_hand_quantity),
    updatedAt: row.updated_at,
    warehouseId,
    warehouseName,
    warehouseCity,
  });
  response.json({ products: [
    ...unassignedResult.rows.map((row) => mapProduct(row)),
    ...warehouseResult.rows.map((row) => mapProduct(row, row.warehouse_id, row.warehouse_name, row.warehouse_city)),
  ] });
});

router.post("/manufacturer/purchase-orders/:purchaseOrderId/shipments", requireBusinessType("MANUFACTURER"), requirePermission("shipments.manage"), async (request, response) => {
  const parsed = createShipmentSchema.safeParse(request.body);
  if (!parsed.success) return response.status(400).json({ error: validationError(parsed) });
  const organizationId = request.user.organization.id;
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const orderResult = await client.query([
      "SELECT id, po_number, wholesale_organization_id, status FROM wholesale_purchase_orders",
      "WHERE id = $1 AND manufacturer_organization_id = $2 FOR UPDATE",
    ].join(" "), [request.params.purchaseOrderId, organizationId]);
    const order = orderResult.rows[0];
    if (!order) {
      await client.query("ROLLBACK");
      return response.status(404).json({ error: "That purchase order was not found in your workspace." });
    }
    if (!["ACCEPTED", "PARTIALLY_ACCEPTED"].includes(order.status)) {
      await client.query("ROLLBACK");
      return response.status(409).json({ error: "Only accepted purchase orders can be prepared for shipment." });
    }

    const lineIds = parsed.data.lines.map((line) => line.purchaseOrderLineId);
    const linesResult = await client.query([
      "SELECT id, product_id, product_name, sku, pack_size, unit_of_measure, accepted_quantity, dispatched_quantity",
      "FROM wholesale_purchase_order_lines WHERE purchase_order_id = $1 AND id = ANY($2::uuid[])",
      "ORDER BY product_id FOR UPDATE",
    ].join(" "), [order.id, lineIds]);
    if (linesResult.rowCount !== parsed.data.lines.length) {
      await client.query("ROLLBACK");
      return response.status(400).json({ error: "One or more selected products do not belong to this purchase order." });
    }
    const preparingResult = await client.query([
      "SELECT sl.purchase_order_line_id, COALESCE(SUM(sl.quantity), 0)::int AS planned_quantity",
      "FROM manufacturer_shipment_lines sl JOIN manufacturer_shipments s ON s.id = sl.shipment_id",
      "WHERE s.purchase_order_id = $1 AND s.status = 'PREPARING' GROUP BY sl.purchase_order_line_id",
    ].join(" "), [order.id]);
    const plannedByLine = new Map(preparingResult.rows.map((row) => [row.purchase_order_line_id, row.planned_quantity]));
    const requestedByLine = new Map(parsed.data.lines.map((line) => [line.purchaseOrderLineId, line.quantity]));
    const orderLinesById = new Map(linesResult.rows.map((line) => [line.id, line]));
    for (const [lineId, quantity] of requestedByLine) {
      const line = orderLinesById.get(lineId);
      const accepted = Number(line.accepted_quantity || 0);
      const dispatched = Number(line.dispatched_quantity || 0);
      const alreadyPlanned = Number(plannedByLine.get(lineId) || 0);
      if (quantity > accepted - dispatched - alreadyPlanned) {
        await client.query("ROLLBACK");
        return response.status(409).json({ error: line.product_name + " has only " + Math.max(0, accepted - dispatched - alreadyPlanned) + " accepted units left to prepare." });
      }
    }

    const shipmentNumber = makeShipmentNumber();
    const shipmentResult = await client.query([
      "INSERT INTO manufacturer_shipments",
      "(shipment_number, purchase_order_id, manufacturer_organization_id, wholesale_organization_id, transporter_name, tracking_reference, estimated_delivery_date, note, created_by)",
      "VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)",
      "RETURNING id, status, created_at",
    ].join(" "), [shipmentNumber, order.id, organizationId, order.wholesale_organization_id, parsed.data.transporterName, parsed.data.trackingReference, parsed.data.estimatedDeliveryDate || null, parsed.data.note, request.user.id]);
    const shipment = shipmentResult.rows[0];
    for (const [lineId, quantity] of requestedByLine) {
      const line = orderLinesById.get(lineId);
      await client.query([
        "INSERT INTO manufacturer_shipment_lines",
        "(shipment_id, purchase_order_id, manufacturer_organization_id, wholesale_organization_id, purchase_order_line_id, product_id, product_name, sku, pack_size, unit_of_measure, quantity)",
        "VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)",
      ].join(" "), [shipment.id, order.id, organizationId, order.wholesale_organization_id, line.id, line.product_id, line.product_name, line.sku, line.pack_size, line.unit_of_measure, quantity]);
    }
    await insertEvent(client, { shipmentId: shipment.id, organizationId, actorUserId: request.user.id, eventType: "PREPARED", status: "PREPARING", note: parsed.data.note });
    const details = { shipmentNumber, poNumber: order.po_number, lineCount: requestedByLine.size };
    await insertAudit(client, { organizationId, actorUserId: request.user.id, action: "MANUFACTURER_SHIPMENT_PREPARED", shipmentId: shipment.id, details });
    await insertAudit(client, { organizationId: order.wholesale_organization_id, actorUserId: request.user.id, action: "INBOUND_SHIPMENT_PREPARED", shipmentId: shipment.id, details });
    await client.query("COMMIT");
    return response.status(201).json({ shipment: { id: shipment.id, shipmentNumber, purchaseOrderId: order.id, poNumber: order.po_number, status: shipment.status, createdAt: shipment.created_at } });
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
});

router.post("/manufacturer/shipments/:shipmentId/dispatch", requireBusinessType("MANUFACTURER"), requirePermission("shipments.manage"), async (request, response) => {
  const organizationId = request.user.organization.id;
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const shipmentResult = await client.query([
      "SELECT s.id, s.shipment_number, s.purchase_order_id, s.wholesale_organization_id, s.status, o.po_number",
      "FROM manufacturer_shipments s JOIN wholesale_purchase_orders o ON o.id = s.purchase_order_id",
      "WHERE s.id = $1 AND s.manufacturer_organization_id = $2 FOR UPDATE OF s",
    ].join(" "), [request.params.shipmentId, organizationId]);
    const shipment = shipmentResult.rows[0];
    if (!shipment) {
      await client.query("ROLLBACK");
      return response.status(404).json({ error: "That shipment was not found in your workspace." });
    }
    if (shipment.status !== "PREPARING") {
      await client.query("ROLLBACK");
      return response.status(409).json({ error: "Only a shipment being prepared can be dispatched." });
    }
    const linesResult = await client.query([
      "SELECT sl.purchase_order_line_id, sl.product_id, sl.product_name, sl.quantity, sl.unit_of_measure,",
      "l.accepted_quantity, l.dispatched_quantity, i.on_hand_quantity, i.reserved_quantity",
      "FROM manufacturer_shipment_lines sl",
      "JOIN wholesale_purchase_order_lines l ON l.id = sl.purchase_order_line_id AND l.purchase_order_id = sl.purchase_order_id",
      "JOIN manufacturer_inventory i ON i.organization_id = sl.manufacturer_organization_id AND i.product_id = sl.product_id",
      "WHERE sl.shipment_id = $1 ORDER BY sl.product_id FOR UPDATE OF l, i",
    ].join(" "), [shipment.id]);
    if (!linesResult.rowCount) {
      await client.query("ROLLBACK");
      return response.status(409).json({ error: "This shipment has no products to dispatch." });
    }
    for (const line of linesResult.rows) {
      if (Number(line.dispatched_quantity) + Number(line.quantity) > Number(line.accepted_quantity || 0)) {
        await client.query("ROLLBACK");
        return response.status(409).json({ error: line.product_name + " no longer has enough accepted quantity left to dispatch." });
      }
      if (Number(line.quantity) > Number(line.on_hand_quantity) || Number(line.quantity) > Number(line.reserved_quantity)) {
        await client.query("ROLLBACK");
        return response.status(409).json({ error: line.product_name + " no longer has enough on-hand reserved stock to dispatch." });
      }
    }
    for (const line of linesResult.rows) {
      const before = Number(line.on_hand_quantity);
      const after = before - Number(line.quantity);
      await client.query([
        "UPDATE manufacturer_inventory SET on_hand_quantity = $1, reserved_quantity = reserved_quantity - $2, updated_at = NOW()",
        "WHERE organization_id = $3 AND product_id = $4",
      ].join(" "), [after, line.quantity, organizationId, line.product_id]);
      await client.query([
        "UPDATE wholesale_purchase_order_lines SET dispatched_quantity = dispatched_quantity + $1",
        "WHERE id = $2 AND purchase_order_id = $3",
      ].join(" "), [line.quantity, line.purchase_order_line_id, shipment.purchase_order_id]);
      await client.query([
        "INSERT INTO manufacturer_stock_movements",
        "(organization_id, product_id, actor_user_id, movement_type, quantity, quantity_before, quantity_after, unit_of_measure, reason)",
        "VALUES ($1, $2, $3, 'DECREASE', $4, $5, $6, $7, $8)",
      ].join(" "), [organizationId, line.product_id, request.user.id, line.quantity, before, after, line.unit_of_measure, "Shipment " + shipment.shipment_number + " dispatched for " + shipment.po_number]);
    }
    await client.query([
      "UPDATE manufacturer_shipments SET status = 'DISPATCHED', dispatched_by = $1, dispatched_at = NOW(), updated_at = NOW()",
      "WHERE id = $2 AND manufacturer_organization_id = $3",
    ].join(" "), [request.user.id, shipment.id, organizationId]);
    await insertEvent(client, { shipmentId: shipment.id, organizationId, actorUserId: request.user.id, eventType: "DISPATCHED", status: "DISPATCHED", note: "Shipment dispatched. Manufacturer stock was deducted and reservations were released." });
    const details = { shipmentNumber: shipment.shipment_number, poNumber: shipment.po_number, lineCount: linesResult.rowCount };
    await insertAudit(client, { organizationId, actorUserId: request.user.id, action: "MANUFACTURER_SHIPMENT_DISPATCHED", shipmentId: shipment.id, details });
    await insertAudit(client, { organizationId: shipment.wholesale_organization_id, actorUserId: request.user.id, action: "INBOUND_SHIPMENT_DISPATCHED", shipmentId: shipment.id, details });
    await client.query("COMMIT");
    return response.json({ shipment: await getShipment(shipment.id, "manufacturer_organization_id", organizationId) });
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
});

router.patch("/manufacturer/shipments/:shipmentId/status", requireBusinessType("MANUFACTURER"), requirePermission("shipments.manage"), async (request, response) => {
  const parsed = shipmentStatusSchema.safeParse(request.body);
  if (!parsed.success) return response.status(400).json({ error: validationError(parsed) });
  const organizationId = request.user.organization.id;
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await client.query([
      "SELECT id, status, wholesale_organization_id, shipment_number FROM manufacturer_shipments",
      "WHERE id = $1 AND manufacturer_organization_id = $2 FOR UPDATE",
    ].join(" "), [request.params.shipmentId, organizationId]);
    const shipment = result.rows[0];
    if (!shipment) {
      await client.query("ROLLBACK");
      return response.status(404).json({ error: "That shipment was not found in your workspace." });
    }
    const validNextStatus = (shipment.status === "DISPATCHED" && parsed.data.status === "IN_TRANSIT")
      || (shipment.status === "IN_TRANSIT" && parsed.data.status === "DELIVERED");
    if (!validNextStatus) {
      await client.query("ROLLBACK");
      return response.status(409).json({ error: "Shipment status can move from Dispatched to In transit, then to Delivered." });
    }
    await client.query([
      "UPDATE manufacturer_shipments SET status = $1, delivered_at = CASE WHEN $1 = 'DELIVERED' THEN NOW() ELSE NULL END, updated_at = NOW()",
      "WHERE id = $2 AND manufacturer_organization_id = $3",
    ].join(" "), [parsed.data.status, shipment.id, organizationId]);
    await insertEvent(client, { shipmentId: shipment.id, organizationId, actorUserId: request.user.id, eventType: parsed.data.status, status: parsed.data.status, note: parsed.data.note, location: parsed.data.location });
    const details = { shipmentNumber: shipment.shipment_number, status: parsed.data.status, location: parsed.data.location };
    await insertAudit(client, { organizationId, actorUserId: request.user.id, action: "MANUFACTURER_SHIPMENT_STATUS_UPDATED", shipmentId: shipment.id, details });
    await insertAudit(client, { organizationId: shipment.wholesale_organization_id, actorUserId: request.user.id, action: "INBOUND_SHIPMENT_STATUS_UPDATED", shipmentId: shipment.id, details });
    await client.query("COMMIT");
    return response.json({ shipment: await getShipment(shipment.id, "manufacturer_organization_id", organizationId) });
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
});

router.post("/wholesale/shipments/:shipmentId/receipt", requireBusinessType("WHOLESALE"), requirePermission("purchase_orders.receive"), async (request, response) => {
  const parsed = shipmentReceiptSchema.safeParse(request.body);
  if (!parsed.success) return response.status(400).json({ error: validationError(parsed) });
  const organizationId = request.user.organization.id;
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const shipmentResult = await client.query([
      "SELECT s.id, s.shipment_number, s.status, s.manufacturer_organization_id, o.po_number",
      "FROM manufacturer_shipments s JOIN wholesale_purchase_orders o ON o.id = s.purchase_order_id",
      "WHERE s.id = $1 AND s.wholesale_organization_id = $2 FOR UPDATE OF s",
    ].join(" "), [request.params.shipmentId, organizationId]);
    const shipment = shipmentResult.rows[0];
    if (!shipment) {
      await client.query("ROLLBACK");
      return response.status(404).json({ error: "That shipment was not found in your workspace." });
    }
    if (!["DELIVERED", "PARTIALLY_RECEIVED"].includes(shipment.status)) {
      await client.query("ROLLBACK");
      return response.status(409).json({ error: "Record receipt after the manufacturer marks the shipment delivered." });
    }
    const warehouseResult = await client.query([
      "SELECT id, name, capacity_units, is_active FROM wholesale_warehouses",
      "WHERE id = $1 AND organization_id = $2 FOR UPDATE",
    ].join(" "), [parsed.data.warehouseId, organizationId]);
    const warehouse = warehouseResult.rows[0];
    if (!warehouse) {
      await client.query("ROLLBACK");
      return response.status(404).json({ error: "Choose a warehouse from your workspace before recording receipt." });
    }
    if (!warehouse.is_active) {
      await client.query("ROLLBACK");
      return response.status(409).json({ error: "Receipt can only be recorded to an active warehouse." });
    }
    const linesResult = await client.query([
      "SELECT id, product_id, product_name, sku, pack_size, unit_of_measure, quantity, received_quantity",
      "FROM manufacturer_shipment_lines WHERE shipment_id = $1 ORDER BY product_id FOR UPDATE",
    ].join(" "), [shipment.id]);
    if (linesResult.rowCount !== parsed.data.lines.length) {
      await client.query("ROLLBACK");
      return response.status(400).json({ error: "Include one received quantity for every product in the shipment." });
    }
    const receiptByLineId = new Map(parsed.data.lines.map((line) => [line.shipmentLineId, line.quantity]));
    const shipmentLinesById = new Map(linesResult.rows.map((line) => [line.id, line]));
    for (const line of linesResult.rows) {
      if (!receiptByLineId.has(line.id)) {
        await client.query("ROLLBACK");
        return response.status(400).json({ error: "Include one received quantity for every product in the shipment." });
      }
      const newReceived = Number(line.received_quantity) + Number(receiptByLineId.get(line.id));
      if (newReceived > Number(line.quantity)) {
        await client.query("ROLLBACK");
        return response.status(400).json({ error: "A received quantity cannot exceed the quantity dispatched." });
      }
    }
    const receivingQuantity = [...receiptByLineId.values()].reduce((sum, quantity) => sum + Number(quantity), 0);
    const capacityResult = await client.query([
      "SELECT COALESCE(SUM(on_hand_quantity), 0)::int AS used_capacity_units FROM wholesale_warehouse_inventory",
      "WHERE wholesale_organization_id = $1 AND warehouse_id = $2",
    ].join(" "), [organizationId, warehouse.id]);
    const usedCapacity = Number(capacityResult.rows[0].used_capacity_units);
    if (warehouse.capacity_units !== null && usedCapacity + receivingQuantity > Number(warehouse.capacity_units)) {
      await client.query("ROLLBACK");
      return response.status(409).json({ error: "This receipt exceeds the selected warehouse capacity. Choose another warehouse or receive fewer units." });
    }
    for (const line of linesResult.rows) {
      const quantity = Number(receiptByLineId.get(line.id));
      if (!quantity) continue;
      const receivedAfter = Number(line.received_quantity) + quantity;
      await client.query("UPDATE manufacturer_shipment_lines SET received_quantity = $1 WHERE id = $2", [receivedAfter, line.id]);
      const inventoryResult = await client.query([
        "INSERT INTO wholesale_inventory",
        "(wholesale_organization_id, manufacturer_organization_id, product_id, product_name, sku, pack_size, unit_of_measure, on_hand_quantity)",
        "VALUES ($1, $2, $3, $4, $5, $6, $7, $8)",
        "ON CONFLICT (wholesale_organization_id, manufacturer_organization_id, product_id)",
        "DO UPDATE SET on_hand_quantity = wholesale_inventory.on_hand_quantity + EXCLUDED.on_hand_quantity, updated_at = NOW()",
        "RETURNING on_hand_quantity",
      ].join(" "), [organizationId, shipment.manufacturer_organization_id, line.product_id, line.product_name, line.sku, line.pack_size, line.unit_of_measure, quantity]);
      const after = Number(inventoryResult.rows[0].on_hand_quantity);
      await client.query([
        "INSERT INTO wholesale_inventory_movements",
        "(wholesale_organization_id, manufacturer_organization_id, product_id, shipment_id, shipment_line_id, actor_user_id, quantity, quantity_before, quantity_after, unit_of_measure)",
        "VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)",
      ].join(" "), [organizationId, shipment.manufacturer_organization_id, line.product_id, shipment.id, line.id, request.user.id, quantity, after - quantity, after, line.unit_of_measure]);
      const warehouseInventoryResult = await client.query([
        "INSERT INTO wholesale_warehouse_inventory",
        "(wholesale_organization_id, warehouse_id, manufacturer_organization_id, product_id, on_hand_quantity)",
        "VALUES ($1, $2, $3, $4, $5)",
        "ON CONFLICT (wholesale_organization_id, warehouse_id, manufacturer_organization_id, product_id)",
        "DO UPDATE SET on_hand_quantity = wholesale_warehouse_inventory.on_hand_quantity + EXCLUDED.on_hand_quantity, updated_at = NOW()",
        "RETURNING on_hand_quantity",
      ].join(" "), [organizationId, warehouse.id, shipment.manufacturer_organization_id, line.product_id, quantity]);
      const warehouseAfter = Number(warehouseInventoryResult.rows[0].on_hand_quantity);
      await client.query([
        "INSERT INTO wholesale_warehouse_inventory_movements",
        "(wholesale_organization_id, warehouse_id, manufacturer_organization_id, product_id, shipment_id, shipment_line_id, actor_user_id, movement_type, quantity, quantity_before, quantity_after, unit_of_measure, note)",
        "VALUES ($1, $2, $3, $4, $5, $6, $7, 'RECEIPT', $8, $9, $10, $11, $12)",
      ].join(" "), [organizationId, warehouse.id, shipment.manufacturer_organization_id, line.product_id, shipment.id, line.id, request.user.id, quantity, warehouseAfter - quantity, warehouseAfter, line.unit_of_measure, parsed.data.note]);
    }
    const allReceived = linesResult.rows.every((line) => Number(line.received_quantity) + Number(receiptByLineId.get(line.id)) === Number(line.quantity));
    const status = allReceived ? "RECEIVED" : "PARTIALLY_RECEIVED";
    await client.query([
      "UPDATE manufacturer_shipments SET status = $1, received_at = CASE WHEN $1 = 'RECEIVED' THEN NOW() ELSE NULL END, updated_at = NOW()",
      "WHERE id = $2 AND wholesale_organization_id = $3",
    ].join(" "), [status, shipment.id, organizationId]);
    const eventNote = parsed.data.note || (allReceived ? "Receipt confirmed. Units were added to the selected warehouse." : "Partial receipt confirmed. Recorded units were added to the selected warehouse.");
    const eventLocation = [warehouse.name, parsed.data.location].filter(Boolean).join(" · ").slice(0, 200);
    await insertEvent(client, { shipmentId: shipment.id, organizationId, actorUserId: request.user.id, eventType: status, status, note: eventNote, location: eventLocation });
    const details = { shipmentNumber: shipment.shipment_number, poNumber: shipment.po_number, status, warehouse: warehouse.name, location: parsed.data.location };
    await insertAudit(client, { organizationId, actorUserId: request.user.id, action: "WHOLESALE_SHIPMENT_RECEIVED", shipmentId: shipment.id, details });
    await insertAudit(client, { organizationId: shipment.manufacturer_organization_id, actorUserId: request.user.id, action: "WHOLESALE_RECEIPT_RECORDED", shipmentId: shipment.id, details });
    await client.query("COMMIT");
    return response.json({ shipment: await getShipment(shipment.id, "wholesale_organization_id", organizationId), status });
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
});

export default router;
