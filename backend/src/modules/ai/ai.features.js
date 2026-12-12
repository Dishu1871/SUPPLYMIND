import { hasPermission } from "../../auth/permissions.js";
import { pool } from "../../db/pool.js";

const replenishmentPattern = /\b(low[ -]?stock|reorder|replenish(?:ment)?|restock(?:ing)?|stockouts?|running low|need(?:s)? restocking)\b/i;
const exceptionPattern = /\b(exceptions?|late|overdue|delays?|delayed|stalled|partially received|partial receipts?)\b/i;
const digestPattern = /\b(operations digest|activity digest|activity report|recent operations|summari[sz]e (?:my |our |the )?(?:recent )?(?:operations|activity)|summary of (?:my |our )?(?:recent )?operations|last 30 days)\b/i;

const demandWindowDays = 30;
const stalledAfterDays = 7;

function makeSource(id, kind, reference, status, href) {
  return { id, kind, reference, status, href };
}

function recordWithSource(source, fields) {
  return { ...fields, sourceId: source.id };
}

async function manufacturerReplenishment(organizationId) {
  const result = await pool.query([
    "SELECT p.id AS product_id, p.name, p.sku, p.unit_of_measure, b.name AS brand_name,",
    "GREATEST(COALESCE(i.on_hand_quantity, 0) - COALESCE(i.reserved_quantity, 0), 0)::int AS available_quantity,",
    "COALESCE(recent.requested_units, 0)::int AS recent_order_units",
    "FROM manufacturer_products p",
    "JOIN manufacturer_brands b ON b.id = p.brand_id AND b.organization_id = p.organization_id",
    "LEFT JOIN manufacturer_inventory i ON i.organization_id = p.organization_id AND i.product_id = p.id",
    "LEFT JOIN LATERAL (",
    "SELECT SUM(COALESCE(l.accepted_quantity, l.requested_quantity))::int AS requested_units",
    "FROM wholesale_purchase_order_lines l",
    "JOIN wholesale_purchase_orders o ON o.id = l.purchase_order_id",
    "WHERE o.manufacturer_organization_id = p.organization_id AND l.product_id = p.id",
    "AND o.status IN ('SUBMITTED', 'ACCEPTED', 'PARTIALLY_ACCEPTED')",
    "AND o.created_at >= NOW() - INTERVAL '30 days'",
    ") recent ON TRUE",
    "WHERE p.organization_id = $1 AND p.is_active = TRUE",
    "AND COALESCE(recent.requested_units, 0) > 0",
    "AND GREATEST(COALESCE(i.on_hand_quantity, 0) - COALESCE(i.reserved_quantity, 0), 0) < recent.requested_units",
    "ORDER BY (recent.requested_units - GREATEST(COALESCE(i.on_hand_quantity, 0) - COALESCE(i.reserved_quantity, 0), 0)) DESC, lower(p.name)",
    "LIMIT 8",
  ].join(" "), [organizationId]);
  return result.rows.map((row) => ({
    productId: row.product_id,
    name: row.name,
    brand: row.brand_name,
    sku: row.sku,
    unitOfMeasure: row.unit_of_measure,
    availableQuantity: Number(row.available_quantity),
    requestedUnitsInRecentOrders: Number(row.recent_order_units),
    gapVersusRecentOrderUnits: Math.max(0, Number(row.recent_order_units) - Number(row.available_quantity)),
  }));
}

async function wholesaleReplenishment(organizationId) {
  const result = await pool.query([
    "SELECT i.product_id, i.manufacturer_organization_id, i.product_name AS name, i.sku, i.unit_of_measure,",
    "COALESCE(b.name, '') AS brand_name, m.name AS manufacturer_name,",
    "GREATEST(i.on_hand_quantity - COALESCE(reserved.reserved_quantity, 0), 0)::int AS available_quantity,",
    "COALESCE(demand.dispatched_units, 0)::int AS recent_demand_units",
    "FROM wholesale_inventory i",
    "JOIN organizations m ON m.id = i.manufacturer_organization_id",
    "LEFT JOIN manufacturer_products p ON p.id = i.product_id AND p.organization_id = i.manufacturer_organization_id",
    "LEFT JOIN manufacturer_brands b ON b.id = p.brand_id AND b.organization_id = p.organization_id",
    "LEFT JOIN LATERAL (",
    "SELECT SUM(wi.reserved_quantity)::int AS reserved_quantity FROM wholesale_warehouse_inventory wi",
    "WHERE wi.wholesale_organization_id = i.wholesale_organization_id",
    "AND wi.manufacturer_organization_id = i.manufacturer_organization_id AND wi.product_id = i.product_id",
    ") reserved ON TRUE",
    "LEFT JOIN LATERAL (",
    "SELECT SUM(mv.quantity)::int AS dispatched_units FROM wholesale_retailer_inventory_movements mv",
    "WHERE mv.wholesale_organization_id = i.wholesale_organization_id",
    "AND mv.manufacturer_organization_id = i.manufacturer_organization_id AND mv.product_id = i.product_id",
    "AND mv.movement_type = 'DISPATCH' AND mv.created_at >= NOW() - INTERVAL '30 days'",
    ") demand ON TRUE",
    "WHERE i.wholesale_organization_id = $1 AND COALESCE(demand.dispatched_units, 0) > 0",
    "AND GREATEST(i.on_hand_quantity - COALESCE(reserved.reserved_quantity, 0), 0) < demand.dispatched_units",
    "ORDER BY (demand.dispatched_units - GREATEST(i.on_hand_quantity - COALESCE(reserved.reserved_quantity, 0), 0)) DESC, lower(i.product_name)",
    "LIMIT 8",
  ].join(" "), [organizationId]);
  return result.rows.map((row) => ({
    productId: row.product_id,
    manufacturerOrganizationId: row.manufacturer_organization_id,
    name: row.name,
    brand: row.brand_name,
    manufacturer: row.manufacturer_name,
    sku: row.sku,
    unitOfMeasure: row.unit_of_measure,
    availableQuantity: Number(row.available_quantity),
    dispatchedUnitsInRecentDays: Number(row.recent_demand_units),
    gapVersusRecentDemand: Math.max(0, Number(row.recent_demand_units) - Number(row.available_quantity)),
  }));
}

async function retailerReplenishment(organizationId) {
  const result = await pool.query([
    "SELECT p.id AS product_id, c.wholesale_organization_id, wholesaler.name AS wholesale_name,",
    "p.name, p.sku, p.unit_of_measure, b.name AS brand_name,",
    "COALESCE(current_stock.available_quantity, 0)::int AS available_quantity,",
    "COALESCE(recent.demand_units, 0)::int AS recent_demand_units",
    "FROM wholesale_retailer_connections c",
    "JOIN organizations wholesaler ON wholesaler.id = c.wholesale_organization_id AND wholesaler.business_type = 'WHOLESALE'",
    "JOIN wholesale_inventory i ON i.wholesale_organization_id = c.wholesale_organization_id",
    "JOIN manufacturer_products p ON p.id = i.product_id AND p.organization_id = i.manufacturer_organization_id AND p.is_active = TRUE",
    "LEFT JOIN manufacturer_brands b ON b.id = p.brand_id AND b.organization_id = p.organization_id",
    "LEFT JOIN LATERAL (",
    "SELECT SUM(wi.on_hand_quantity - wi.reserved_quantity)::int AS available_quantity",
    "FROM wholesale_warehouse_inventory wi",
    "JOIN wholesale_warehouses w ON w.id = wi.warehouse_id AND w.organization_id = wi.wholesale_organization_id AND w.is_active = TRUE",
    "WHERE wi.wholesale_organization_id = c.wholesale_organization_id",
    "AND wi.manufacturer_organization_id = i.manufacturer_organization_id AND wi.product_id = i.product_id",
    ") current_stock ON TRUE",
    "LEFT JOIN LATERAL (",
    "SELECT SUM(sl.quantity)::int AS demand_units",
    "FROM wholesale_retailer_shipments s",
    "JOIN wholesale_retailer_shipment_lines sl ON sl.shipment_id = s.id",
    "WHERE s.retailer_organization_id = c.retailer_organization_id",
    "AND s.wholesale_organization_id = c.wholesale_organization_id",
    "AND sl.manufacturer_organization_id = i.manufacturer_organization_id AND sl.product_id = i.product_id",
    "AND s.dispatched_at >= NOW() - INTERVAL '30 days'",
    ") recent ON TRUE",
    "WHERE c.retailer_organization_id = $1 AND c.status = 'ACTIVE'",
    "AND COALESCE(recent.demand_units, 0) > 0",
    "AND COALESCE(current_stock.available_quantity, 0) < recent.demand_units",
    "ORDER BY (recent.demand_units - COALESCE(current_stock.available_quantity, 0)) DESC, lower(p.name), lower(wholesaler.name)",
    "LIMIT 8",
  ].join(" "), [organizationId]);
  return result.rows.map((row) => ({
    productId: row.product_id,
    wholesaleOrganizationId: row.wholesale_organization_id,
    name: row.name,
    brand: row.brand_name || "",
    sku: row.sku,
    unitOfMeasure: row.unit_of_measure,
    availableQuantity: Number(row.available_quantity),
    dispatchedUnitsInRecentDays: Number(row.recent_demand_units),
    gapVersusRecentDemand: Math.max(0, Number(row.recent_demand_units) - Number(row.available_quantity)),
    availableFrom: row.wholesale_name,
  }));
}

async function resolveReplenishment(user) {
  const allowed = user.businessType === "MANUFACTURER"
    ? hasPermission(user, "inventory.manage") && hasPermission(user, "purchase_orders.read")
    : user.businessType === "WHOLESALE"
      ? hasPermission(user, "inventory.read")
      : hasPermission(user, "catalog.read") && hasPermission(user, "orders.read");
  if (!allowed) {
    return { directAnswer: "Your workspace role does not have permission to view replenishment insights." };
  }

  const organizationId = user.organization.id;
  const products = user.businessType === "MANUFACTURER"
    ? await manufacturerReplenishment(organizationId)
    : user.businessType === "WHOLESALE"
      ? await wholesaleReplenishment(organizationId)
      : await retailerReplenishment(organizationId);

  const href = user.businessType === "MANUFACTURER"
    ? "/app/manufacturer/stock"
    : user.businessType === "WHOLESALE"
      ? "/app/wholesale/inventory"
      : "/app/retailer/catalog";
  const sources = products.map((product) => {
    const id = user.businessType === "RETAILER"
      ? "restock:" + product.wholesaleOrganizationId + ":" + product.productId
      : "restock:" + product.productId;
    return makeSource(
      id,
      "Replenishment signal",
      product.sku + " · " + product.name,
      "Available: " + product.availableQuantity + " " + product.unitOfMeasure,
      href,
    );
  });
  const modelProducts = products.map((product, index) => recordWithSource(sources[index], {
    name: product.name,
    brand: product.brand,
    sku: product.sku,
    unitOfMeasure: product.unitOfMeasure,
    availableQuantity: product.availableQuantity,
    recentOrderOrDispatchUnits: product.requestedUnitsInRecentOrders ?? product.dispatchedUnitsInRecentDays,
    gapVersusRecentDemand: product.gapVersusRecentOrderUnits ?? product.gapVersusRecentDemand,
    availableFrom: product.availableFrom,
    manufacturer: product.manufacturer,
  }));

  return {
    modelContext: {
      recordType: "replenishment_insights",
      businessType: user.businessType,
      demandWindowDays,
      method: user.businessType === "MANUFACTURER"
        ? "Compares current available stock with requested or accepted units in submitted, accepted, or partially accepted wholesale purchase orders created in the last 30 days."
        : "Compares current available stock with actual dispatched units in the last 30 days.",
      limitation: "This is a screening signal, not a configured minimum stock level, safety-stock calculation, forecast, or purchase instruction. A positive gap is recent demand minus current available stock.",
      candidates: modelProducts,
    },
    sources,
  };
}

async function manufacturerShipmentCandidates(organizationId) {
  const result = await pool.query([
    "SELECT s.id, s.shipment_number, s.status, s.estimated_delivery_date, s.created_at,",
    "COALESCE(last_event.occurred_at, s.updated_at, s.created_at) AS last_progress_at,",
    "COALESCE(lines.shipped_quantity, 0)::int AS shipped_quantity,",
    "COALESCE(lines.received_quantity, 0)::int AS received_quantity,",
    "(s.estimated_delivery_date < CURRENT_DATE AND s.status NOT IN ('DELIVERED', 'PARTIALLY_RECEIVED', 'RECEIVED')) AS is_late,",
    "(s.status IN ('PREPARING', 'DISPATCHED', 'IN_TRANSIT') AND COALESCE(last_event.occurred_at, s.updated_at, s.created_at) < NOW() - INTERVAL '7 days') AS is_stalled,",
    "(s.status = 'PARTIALLY_RECEIVED') AS is_partially_received",
    "FROM manufacturer_shipments s",
    "LEFT JOIN LATERAL (SELECT MAX(e.created_at) AS occurred_at FROM manufacturer_shipment_events e",
    "WHERE e.shipment_id = s.id AND e.organization_id IN (s.manufacturer_organization_id, s.wholesale_organization_id)) last_event ON TRUE",
    "LEFT JOIN LATERAL (SELECT SUM(l.quantity)::int AS shipped_quantity, SUM(l.received_quantity)::int AS received_quantity",
    "FROM manufacturer_shipment_lines l WHERE l.shipment_id = s.id) lines ON TRUE",
    "WHERE s.manufacturer_organization_id = $1 AND (",
    "(s.estimated_delivery_date < CURRENT_DATE AND s.status NOT IN ('DELIVERED', 'PARTIALLY_RECEIVED', 'RECEIVED'))",
    "OR (s.status IN ('PREPARING', 'DISPATCHED', 'IN_TRANSIT') AND COALESCE(last_event.occurred_at, s.updated_at, s.created_at) < NOW() - INTERVAL '7 days')",
    "OR s.status = 'PARTIALLY_RECEIVED')",
    "ORDER BY s.updated_at ASC LIMIT 30",
  ].join(" "), [organizationId]);
  return result.rows.map((row) => ({ ...row, shipmentKind: "manufacturer" }));
}

async function retailerShipmentCandidates(organizationId, organizationColumn, shipmentKind) {
  const result = await pool.query([
    "SELECT s.id, s.shipment_number, s.status, s.estimated_delivery_date, s.created_at,",
    "COALESCE(last_event.occurred_at, s.updated_at, s.created_at) AS last_progress_at,",
    "COALESCE(lines.shipped_quantity, 0)::int AS shipped_quantity,",
    "NULL::int AS received_quantity,",
    "(s.estimated_delivery_date < CURRENT_DATE AND s.status NOT IN ('DELIVERED', 'RECEIVED')) AS is_late,",
    "(s.status IN ('PREPARING', 'DISPATCHED', 'IN_TRANSIT') AND COALESCE(last_event.occurred_at, s.updated_at, s.created_at) < NOW() - INTERVAL '7 days') AS is_stalled,",
    "FALSE AS is_partially_received",
    "FROM wholesale_retailer_shipments s",
    "LEFT JOIN LATERAL (SELECT MAX(e.created_at) AS occurred_at FROM wholesale_retailer_shipment_events e",
    "WHERE e.shipment_id = s.id AND e.organization_id IN (s.wholesale_organization_id, s.retailer_organization_id)) last_event ON TRUE",
    "LEFT JOIN LATERAL (SELECT SUM(l.quantity)::int AS shipped_quantity FROM wholesale_retailer_shipment_lines l",
    "WHERE l.shipment_id = s.id) lines ON TRUE",
    "WHERE s." + organizationColumn + " = $1 AND (",
    "(s.estimated_delivery_date < CURRENT_DATE AND s.status NOT IN ('DELIVERED', 'RECEIVED'))",
    "OR (s.status IN ('PREPARING', 'DISPATCHED', 'IN_TRANSIT') AND COALESCE(last_event.occurred_at, s.updated_at, s.created_at) < NOW() - INTERVAL '7 days'))",
    "ORDER BY s.updated_at ASC LIMIT 30",
  ].join(" "), [organizationId]);
  return result.rows.map((row) => ({ ...row, shipmentKind }));
}

function mapException(row, user) {
  const flags = [];
  if (row.is_late) flags.push("past_estimated_delivery");
  if (row.is_stalled) flags.push("no_recorded_progress_for_7_days");
  if (row.is_partially_received) flags.push("partially_received");
  const href = row.shipmentKind === "manufacturer"
    ? user.businessType === "MANUFACTURER" ? "/app/manufacturer/shipments" : "/app/wholesale/shipments"
    : user.businessType === "WHOLESALE" ? "/app/wholesale/retailer-orders" : "/app/retailer/orders";
  const source = makeSource(
    "exception:" + row.shipmentKind + ":" + row.id,
    "Shipment exception",
    row.shipment_number,
    row.status.replaceAll("_", " "),
    href,
  );
  return {
    source,
    context: recordWithSource(source, {
      shipmentNumber: row.shipment_number,
      currentStatus: row.status,
      exceptionFlags: flags,
      estimatedDeliveryDate: row.estimated_delivery_date,
      lastRecordedProgressAt: row.last_progress_at,
      shippedQuantity: Number(row.shipped_quantity || 0),
      receivedQuantity: row.received_quantity === null ? null : Number(row.received_quantity || 0),
    }),
  };
}

async function resolveShipmentExceptions(user) {
  if (!hasPermission(user, "shipments.read")) {
    return { directAnswer: "Your workspace role does not have permission to view shipment exceptions." };
  }
  const organizationId = user.organization.id;
  let rows = [];
  if (user.businessType === "MANUFACTURER") {
    rows = await manufacturerShipmentCandidates(organizationId);
  } else if (user.businessType === "WHOLESALE") {
    const [incoming, outgoing] = await Promise.all([
      manufacturerShipmentCandidatesForWholesale(organizationId),
      retailerShipmentCandidates(organizationId, "wholesale_organization_id", "retailer"),
    ]);
    rows = [...incoming, ...outgoing];
  } else {
    rows = await retailerShipmentCandidates(organizationId, "retailer_organization_id", "retailer");
  }

  const exceptions = rows.map((row) => mapException(row, user))
    .filter((item) => item.context.exceptionFlags.length > 0)
    .sort((left, right) => {
      const leftPriority = left.context.exceptionFlags.includes("past_estimated_delivery") ? 0 : 1;
      const rightPriority = right.context.exceptionFlags.includes("past_estimated_delivery") ? 0 : 1;
      return leftPriority - rightPriority
        || new Date(left.context.lastRecordedProgressAt) - new Date(right.context.lastRecordedProgressAt);
    }).slice(0, 10);

  return {
    modelContext: {
      recordType: "shipment_exceptions",
      stalledThresholdDays: stalledAfterDays,
      criteria: [
        "Late means estimated delivery date is before today and shipment is not marked delivered, partially received, or received.",
        "Stalled means shipment is preparing, dispatched, or in transit with no recorded progress timestamp for more than 7 days.",
        "Partial receipt is included only when the stored shipment status is PARTIALLY_RECEIVED.",
      ],
      liveTrackingAvailable: false,
      exceptions: exceptions.map((item) => item.context),
    },
    sources: exceptions.map((item) => item.source),
  };
}

async function manufacturerShipmentCandidatesForWholesale(organizationId) {
  const result = await pool.query([
    "SELECT s.id, s.shipment_number, s.status, s.estimated_delivery_date, s.created_at,",
    "COALESCE(last_event.occurred_at, s.updated_at, s.created_at) AS last_progress_at,",
    "COALESCE(lines.shipped_quantity, 0)::int AS shipped_quantity,",
    "COALESCE(lines.received_quantity, 0)::int AS received_quantity,",
    "(s.estimated_delivery_date < CURRENT_DATE AND s.status NOT IN ('DELIVERED', 'PARTIALLY_RECEIVED', 'RECEIVED')) AS is_late,",
    "(s.status IN ('PREPARING', 'DISPATCHED', 'IN_TRANSIT') AND COALESCE(last_event.occurred_at, s.updated_at, s.created_at) < NOW() - INTERVAL '7 days') AS is_stalled,",
    "(s.status = 'PARTIALLY_RECEIVED') AS is_partially_received",
    "FROM manufacturer_shipments s",
    "LEFT JOIN LATERAL (SELECT MAX(e.created_at) AS occurred_at FROM manufacturer_shipment_events e",
    "WHERE e.shipment_id = s.id AND e.organization_id IN (s.manufacturer_organization_id, s.wholesale_organization_id)) last_event ON TRUE",
    "LEFT JOIN LATERAL (SELECT SUM(l.quantity)::int AS shipped_quantity, SUM(l.received_quantity)::int AS received_quantity",
    "FROM manufacturer_shipment_lines l WHERE l.shipment_id = s.id) lines ON TRUE",
    "WHERE s.wholesale_organization_id = $1 AND (",
    "(s.estimated_delivery_date < CURRENT_DATE AND s.status NOT IN ('DELIVERED', 'PARTIALLY_RECEIVED', 'RECEIVED'))",
    "OR (s.status IN ('PREPARING', 'DISPATCHED', 'IN_TRANSIT') AND COALESCE(last_event.occurred_at, s.updated_at, s.created_at) < NOW() - INTERVAL '7 days')",
    "OR s.status = 'PARTIALLY_RECEIVED')",
    "ORDER BY s.updated_at ASC LIMIT 30",
  ].join(" "), [organizationId]);
  return result.rows.map((row) => ({ ...row, shipmentKind: "manufacturer" }));
}

async function recentManufacturerPurchaseOrders(organizationId) {
  const result = await pool.query([
    "SELECT o.id, o.po_number AS reference, o.status, o.created_at, w.name AS counterpart_name,",
    "COUNT(l.id)::int AS product_lines, COALESCE(SUM(l.requested_quantity), 0)::int AS requested_units",
    "FROM wholesale_purchase_orders o",
    "JOIN organizations w ON w.id = o.wholesale_organization_id",
    "LEFT JOIN wholesale_purchase_order_lines l ON l.purchase_order_id = o.id",
    "WHERE o.manufacturer_organization_id = $1 AND o.created_at >= NOW() - INTERVAL '30 days'",
    "GROUP BY o.id, w.name ORDER BY o.created_at DESC LIMIT 6",
  ].join(" "), [organizationId]);
  return result.rows;
}

async function recentWholesalePurchaseOrders(organizationId) {
  const result = await pool.query([
    "SELECT o.id, o.po_number AS reference, o.status, o.created_at, m.name AS counterpart_name,",
    "COUNT(l.id)::int AS product_lines, COALESCE(SUM(l.requested_quantity), 0)::int AS requested_units",
    "FROM wholesale_purchase_orders o",
    "JOIN organizations m ON m.id = o.manufacturer_organization_id",
    "LEFT JOIN wholesale_purchase_order_lines l ON l.purchase_order_id = o.id",
    "WHERE o.wholesale_organization_id = $1 AND o.created_at >= NOW() - INTERVAL '30 days'",
    "GROUP BY o.id, m.name ORDER BY o.created_at DESC LIMIT 6",
  ].join(" "), [organizationId]);
  return result.rows;
}

async function recentRetailerOrders(organizationId, organizationColumn, counterpartColumn) {
  const result = await pool.query([
    "SELECT o.id, o.order_number AS reference, o.status, o.created_at, counterpart.name AS counterpart_name,",
    "COUNT(l.id)::int AS product_lines, COALESCE(SUM(l.requested_quantity), 0)::int AS requested_units,",
    "COALESCE(SUM(l.dispatched_quantity), 0)::int AS dispatched_units",
    "FROM wholesale_retailer_orders o",
    "JOIN organizations counterpart ON counterpart.id = o." + counterpartColumn,
    "LEFT JOIN wholesale_retailer_order_lines l ON l.order_id = o.id",
    "WHERE o." + organizationColumn + " = $1 AND o.created_at >= NOW() - INTERVAL '30 days'",
    "GROUP BY o.id, counterpart.name ORDER BY o.created_at DESC LIMIT 6",
  ].join(" "), [organizationId]);
  return result.rows;
}

async function recentManufacturerShipments(organizationId) {
  const result = await pool.query([
    "SELECT s.id, s.shipment_number AS reference, s.status, s.updated_at, s.estimated_delivery_date,",
    "w.name AS counterpart_name, COALESCE(lines.quantity, 0)::int AS units",
    "FROM manufacturer_shipments s JOIN organizations w ON w.id = s.wholesale_organization_id",
    "LEFT JOIN LATERAL (SELECT SUM(l.quantity)::int AS quantity FROM manufacturer_shipment_lines l WHERE l.shipment_id = s.id) lines ON TRUE",
    "WHERE s.manufacturer_organization_id = $1 AND s.created_at >= NOW() - INTERVAL '30 days'",
    "ORDER BY s.updated_at DESC LIMIT 6",
  ].join(" "), [organizationId]);
  return result.rows;
}

async function recentWholesaleIncomingShipments(organizationId) {
  const result = await pool.query([
    "SELECT s.id, s.shipment_number AS reference, s.status, s.updated_at, s.estimated_delivery_date,",
    "m.name AS counterpart_name, COALESCE(lines.quantity, 0)::int AS units",
    "FROM manufacturer_shipments s JOIN organizations m ON m.id = s.manufacturer_organization_id",
    "LEFT JOIN LATERAL (SELECT SUM(l.quantity)::int AS quantity FROM manufacturer_shipment_lines l WHERE l.shipment_id = s.id) lines ON TRUE",
    "WHERE s.wholesale_organization_id = $1 AND s.created_at >= NOW() - INTERVAL '30 days'",
    "ORDER BY s.updated_at DESC LIMIT 6",
  ].join(" "), [organizationId]);
  return result.rows;
}

async function recentRetailerShipments(organizationId, organizationColumn, counterpartColumn) {
  const result = await pool.query([
    "SELECT s.id, s.shipment_number AS reference, s.status, s.updated_at, s.estimated_delivery_date,",
    "counterpart.name AS counterpart_name, COALESCE(lines.quantity, 0)::int AS units",
    "FROM wholesale_retailer_shipments s",
    "JOIN organizations counterpart ON counterpart.id = s." + counterpartColumn,
    "LEFT JOIN LATERAL (SELECT SUM(l.quantity)::int AS quantity FROM wholesale_retailer_shipment_lines l WHERE l.shipment_id = s.id) lines ON TRUE",
    "WHERE s." + organizationColumn + " = $1 AND s.created_at >= NOW() - INTERVAL '30 days'",
    "ORDER BY s.updated_at DESC LIMIT 6",
  ].join(" "), [organizationId]);
  return result.rows;
}

async function recentManufacturerStockMovements(organizationId) {
  const result = await pool.query([
    "SELECT mv.id, mv.movement_type, mv.quantity, mv.unit_of_measure, mv.created_at, p.name AS product_name, p.sku",
    "FROM manufacturer_stock_movements mv",
    "JOIN manufacturer_products p ON p.id = mv.product_id AND p.organization_id = mv.organization_id",
    "WHERE mv.organization_id = $1 AND mv.created_at >= NOW() - INTERVAL '30 days'",
    "ORDER BY mv.created_at DESC LIMIT 6",
  ].join(" "), [organizationId]);
  return result.rows;
}

async function recentWholesaleStockMovements(organizationId) {
  const [warehouse, retailer] = await Promise.all([
    pool.query([
      "SELECT mv.id, mv.movement_type, mv.quantity, mv.unit_of_measure, mv.created_at, i.product_name, i.sku",
      "FROM wholesale_warehouse_inventory_movements mv",
      "JOIN wholesale_inventory i ON i.wholesale_organization_id = mv.wholesale_organization_id",
      "AND i.manufacturer_organization_id = mv.manufacturer_organization_id AND i.product_id = mv.product_id",
      "WHERE mv.wholesale_organization_id = $1 AND mv.created_at >= NOW() - INTERVAL '30 days'",
      "ORDER BY mv.created_at DESC LIMIT 6",
    ].join(" "), [organizationId]),
    pool.query([
      "SELECT mv.id, mv.movement_type, mv.quantity, mv.unit_of_measure, mv.created_at, i.product_name, i.sku",
      "FROM wholesale_retailer_inventory_movements mv",
      "JOIN wholesale_inventory i ON i.wholesale_organization_id = mv.wholesale_organization_id",
      "AND i.manufacturer_organization_id = mv.manufacturer_organization_id AND i.product_id = mv.product_id",
      "WHERE mv.wholesale_organization_id = $1 AND mv.created_at >= NOW() - INTERVAL '30 days'",
      "ORDER BY mv.created_at DESC LIMIT 6",
    ].join(" "), [organizationId]),
  ]);
  return [...warehouse.rows, ...retailer.rows]
    .sort((left, right) => new Date(right.created_at) - new Date(left.created_at))
    .slice(0, 6);
}

function mapDigestRows(rows, kind, href, referenceField, statusField = "status") {
  const sources = [];
  const records = rows.map((row) => {
    const id = "digest:" + kind + ":" + row.id;
    const reference = row[referenceField];
    const status = row[statusField] || row.movement_type || "";
    const source = makeSource(id, kind, reference, status, href);
    sources.push(source);
    return recordWithSource(source, {
      reference,
      status,
      counterpart: row.counterpart_name || undefined,
      createdAt: row.created_at || undefined,
      updatedAt: row.updated_at || undefined,
      estimatedDeliveryDate: row.estimated_delivery_date || undefined,
      productLines: row.product_lines === undefined ? undefined : Number(row.product_lines),
      requestedUnits: row.requested_units === undefined ? undefined : Number(row.requested_units),
      dispatchedUnits: row.dispatched_units === undefined ? undefined : Number(row.dispatched_units),
      units: row.units === undefined ? undefined : Number(row.units),
      product: row.product_name ? { name: row.product_name, sku: row.sku } : undefined,
      movementType: row.movement_type || undefined,
      quantity: row.quantity === undefined ? undefined : Number(row.quantity),
      unitOfMeasure: row.unit_of_measure || undefined,
    });
  });
  return { records, sources };
}

async function resolveOperationsDigest(user) {
  const organizationId = user.organization.id;
  const context = { recordType: "operations_digest", periodDays: 30 };
  const sources = [];

  if (user.businessType === "MANUFACTURER") {
    if (hasPermission(user, "purchase_orders.read")) {
      const orders = await recentManufacturerPurchaseOrders(organizationId);
      const mapped = mapDigestRows(orders, "Wholesale purchase order", "/app/manufacturer/purchase-orders", "reference");
      context.wholesalePurchaseOrders = mapped.records;
      sources.push(...mapped.sources);
    }
    if (hasPermission(user, "inventory.manage")) {
      const movements = await recentManufacturerStockMovements(organizationId);
      const mapped = mapDigestRows(movements, "Stock movement", "/app/manufacturer/stock", "sku", "movement_type");
      context.inventoryChanges = mapped.records;
      sources.push(...mapped.sources);
    }
    if (hasPermission(user, "shipments.read")) {
      const shipments = await recentManufacturerShipments(organizationId);
      const mapped = mapDigestRows(shipments, "Shipment", "/app/manufacturer/shipments", "reference");
      context.shipments = mapped.records;
      sources.push(...mapped.sources);
    }
  } else if (user.businessType === "WHOLESALE") {
    if (hasPermission(user, "purchase_orders.read")) {
      const orders = await recentWholesalePurchaseOrders(organizationId);
      const mapped = mapDigestRows(orders, "Manufacturer purchase order", "/app/wholesale/purchase-orders", "reference");
      context.manufacturerPurchaseOrders = mapped.records;
      sources.push(...mapped.sources);
    }
    if (hasPermission(user, "retailer_orders.read")) {
      const orders = await recentRetailerOrders(organizationId, "wholesale_organization_id", "retailer_organization_id");
      const mapped = mapDigestRows(orders, "Retailer order", "/app/wholesale/retailer-orders", "reference");
      context.retailerOrders = mapped.records;
      sources.push(...mapped.sources);
    }
    if (hasPermission(user, "inventory.read")) {
      const movements = await recentWholesaleStockMovements(organizationId);
      const mapped = mapDigestRows(movements, "Stock movement", "/app/wholesale/inventory", "sku", "movement_type");
      context.inventoryChanges = mapped.records;
      sources.push(...mapped.sources);
    }
    if (hasPermission(user, "shipments.read")) {
      const incoming = await recentWholesaleIncomingShipments(organizationId);
      const incomingMapped = mapDigestRows(incoming, "Incoming shipment", "/app/wholesale/shipments", "reference");
      context.incomingShipments = incomingMapped.records;
      sources.push(...incomingMapped.sources);
    }
    if (hasPermission(user, "retailer_orders.read")) {
      const outgoing = await recentRetailerShipments(organizationId, "wholesale_organization_id", "retailer_organization_id");
      const outgoingMapped = mapDigestRows(outgoing, "Retailer shipment", "/app/wholesale/retailer-orders", "reference");
      context.retailerShipments = outgoingMapped.records;
      sources.push(...outgoingMapped.sources);
    }
  } else {
    if (hasPermission(user, "orders.read")) {
      const orders = await recentRetailerOrders(organizationId, "retailer_organization_id", "wholesale_organization_id");
      const mapped = mapDigestRows(orders, "Retailer order", "/app/retailer/orders", "reference");
      context.orders = mapped.records;
      sources.push(...mapped.sources);
      const shipments = await recentRetailerShipments(organizationId, "retailer_organization_id", "wholesale_organization_id");
      const shipmentMapped = mapDigestRows(shipments, "Shipment", "/app/retailer/orders", "reference");
      context.shipments = shipmentMapped.records;
      sources.push(...shipmentMapped.sources);
    }
  }

  context.perCategoryLimit = 6;
  context.note = "Only recent records from the last 30 days are included, with at most six per permitted category. Relevant counterpart organization names may be included. User identities, contact details, addresses, free-text notes, and tracking references are excluded.";
  return { modelContext: context, sources };
}

export async function resolveAdditionalAssistantFeature(question, user) {
  if (replenishmentPattern.test(question)) return resolveReplenishment(user);
  if (exceptionPattern.test(question)) return resolveShipmentExceptions(user);
  if (digestPattern.test(question)) return resolveOperationsDigest(user);
  return null;
}
