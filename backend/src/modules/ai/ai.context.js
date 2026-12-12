import { hasPermission } from "../../auth/permissions.js";
import { pool } from "../../db/pool.js";

const stockQuestionPattern = /\b(stock|inventory|available|availability|reserved|quantity|units|in stock)\b/i;
const shipmentQuestionPattern = /\b(shipment|shipments|tracking|timeline|in transit|delivery|delivered|dispatched)\b/i;
const latestPattern = /\b(latest|last|most recent)\b/i;
const shipmentReferencePattern = /\b(?:SHP|PO|RTO)[-_][A-Z0-9][A-Z0-9_-]{2,38}\b/i;

const ignoredSearchWords = new Set([
  "a", "about", "after", "all", "an", "and", "are", "at", "available", "availability",
  "be", "can", "check", "current", "details", "do", "does", "explain", "for", "from",
  "full", "get", "give", "have", "how", "i", "in", "is", "it", "latest", "last",
  "many", "me", "most", "much", "my", "of", "on", "or", "our", "please", "recent",
  "reserved", "shipment", "shipments", "show", "sku", "status", "stock", "tell",
  "the", "their", "timeline", "to", "track", "tracking", "units", "what", "whats",
  "when", "where", "which", "who", "with", "workspace", "you", "your",
]);

function normalize(value) {
  return String(value || "")
    .normalize("NFKD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

function searchTerms(question) {
  return [...new Set((String(question).toLowerCase().match(/[\p{L}\p{N}]+/gu) || [])
    .filter((term) => term.length > 1 && !ignoredSearchWords.has(term)))]
    .slice(0, 8);
}

function anyTermCondition(columns, terms, firstParameter) {
  return terms.map((_, index) => {
    const parameter = "$" + (firstParameter + index);
    return "(" + columns.map((column) => "strpos(lower(" + column + "), " + parameter + ") > 0").join(" OR ") + ")";
  }).join(" OR ");
}

function stockSearchSql(columns, terms, firstParameter) {
  return "(" + anyTermCondition(columns, terms, firstParameter) + ")";
}

function stockOrderSql(columns, terms, firstParameter) {
  return terms.map((_, index) => {
    const parameter = "$" + (firstParameter + index);
    const matched = columns.map((column) => "strpos(lower(" + column + "), " + parameter + ") > 0").join(" OR ");
    return "(CASE WHEN (" + matched + ") THEN 1 ELSE 0 END)";
  }).join(" + ");
}

function chooseProduct(rows, question, terms) {
  const normalizedQuestion = normalize(question);
  const ranked = rows.map((row) => {
    const normalizedSku = normalize(row.sku);
    const searchText = normalize([
      row.sku,
      row.name,
      row.brand_name,
      row.manufacturer_name,
      row.wholesale_name,
    ].join(" "));
    const exactSku = normalizedSku.length >= 3 && normalizedQuestion.includes(normalizedSku);
    const matchedTerms = terms.filter((term) => searchText.includes(normalize(term))).length;
    return { row, score: exactSku ? 1000 : matchedTerms };
  }).filter((item) => item.score > 0)
    .sort((left, right) => right.score - left.score);

  if (!ranked.length) return { row: null, ambiguous: false };
  if (ranked.length > 1 && ranked[0].score === ranked[1].score) {
    return { row: null, ambiguous: true };
  }
  return { row: ranked[0].row, ambiguous: false };
}

async function findStockRows(user, terms) {
  const organizationId = user.organization.id;
  const searchValues = terms.map((term) => term.toLowerCase());

  if (user.businessType === "MANUFACTURER") {
    const result = await pool.query([
      "SELECT p.id AS product_id, p.name, p.sku, p.pack_size, p.unit_of_measure, b.name AS brand_name,",
      "COALESCE(i.on_hand_quantity, 0)::int AS on_hand_quantity, COALESCE(i.reserved_quantity, 0)::int AS reserved_quantity",
      "FROM manufacturer_products p",
      "JOIN manufacturer_brands b ON b.id = p.brand_id AND b.organization_id = p.organization_id",
      "LEFT JOIN manufacturer_inventory i ON i.product_id = p.id AND i.organization_id = p.organization_id",
      "WHERE p.organization_id = $1 AND p.is_active = TRUE AND",
      stockSearchSql(["p.sku", "p.name", "b.name"], terms, 2),
      "ORDER BY " + stockOrderSql(["p.sku", "p.name", "b.name"], terms, 2) + " DESC, lower(p.name) LIMIT 50",
    ].join(" "), [organizationId, ...searchValues]);
    return result.rows;
  }

  if (user.businessType === "WHOLESALE") {
    const result = await pool.query([
      "SELECT i.product_id, i.manufacturer_organization_id, i.product_name AS name, i.sku, i.pack_size, i.unit_of_measure,",
      "COALESCE(b.name, '') AS brand_name, m.name AS manufacturer_name, i.on_hand_quantity::int AS on_hand_quantity,",
      "COALESCE(reserved.quantity, 0)::int AS reserved_quantity",
      "FROM wholesale_inventory i",
      "JOIN organizations m ON m.id = i.manufacturer_organization_id",
      "LEFT JOIN manufacturer_products p ON p.id = i.product_id AND p.organization_id = i.manufacturer_organization_id",
      "LEFT JOIN manufacturer_brands b ON b.id = p.brand_id AND b.organization_id = p.organization_id",
      "LEFT JOIN LATERAL (",
      "SELECT SUM(wi.reserved_quantity)::int AS quantity FROM wholesale_warehouse_inventory wi",
      "WHERE wi.wholesale_organization_id = i.wholesale_organization_id",
      "AND wi.manufacturer_organization_id = i.manufacturer_organization_id AND wi.product_id = i.product_id",
      ") reserved ON TRUE",
      "WHERE i.wholesale_organization_id = $1 AND",
      stockSearchSql(["i.sku", "i.product_name", "b.name", "m.name"], terms, 2),
      "ORDER BY " + stockOrderSql(["i.sku", "i.product_name", "b.name", "m.name"], terms, 2) + " DESC, lower(i.product_name), lower(m.name) LIMIT 50",
    ].join(" "), [organizationId, ...searchValues]);
    return result.rows;
  }

  const result = await pool.query([
    "SELECT p.id AS product_id, c.wholesale_organization_id, wholesaler.name AS wholesale_name,",
    "p.name, p.sku, p.pack_size, p.unit_of_measure, b.name AS brand_name, manufacturer.name AS manufacturer_name,",
    "SUM(wi.on_hand_quantity - wi.reserved_quantity)::int AS available_quantity",
    "FROM wholesale_retailer_connections c",
    "JOIN organizations wholesaler ON wholesaler.id = c.wholesale_organization_id AND wholesaler.business_type = 'WHOLESALE'",
    "JOIN wholesale_warehouse_inventory wi ON wi.wholesale_organization_id = c.wholesale_organization_id",
    "JOIN wholesale_warehouses w ON w.id = wi.warehouse_id AND w.organization_id = wi.wholesale_organization_id AND w.is_active = TRUE",
    "JOIN manufacturer_products p ON p.id = wi.product_id AND p.organization_id = wi.manufacturer_organization_id AND p.is_active = TRUE",
    "JOIN organizations manufacturer ON manufacturer.id = wi.manufacturer_organization_id",
    "LEFT JOIN manufacturer_brands b ON b.id = p.brand_id AND b.organization_id = p.organization_id",
    "WHERE c.retailer_organization_id = $1 AND c.status = 'ACTIVE' AND wi.on_hand_quantity > wi.reserved_quantity AND",
    stockSearchSql(["p.sku", "p.name", "b.name", "manufacturer.name"], terms, 2),
    "GROUP BY p.id, c.wholesale_organization_id, wholesaler.name, p.name, p.sku, p.pack_size, p.unit_of_measure, b.name, manufacturer.name",
    "ORDER BY " + stockOrderSql(["p.sku", "p.name", "b.name", "manufacturer.name"], terms, 2) + " DESC, lower(p.name), lower(wholesaler.name) LIMIT 50",
  ].join(" "), [organizationId, ...searchValues]);
  return result.rows;
}

function mapStockRecord(row, businessType) {
  if (businessType === "RETAILER") {
    const available = Number(row.available_quantity || 0);
    const source = {
      id: "stock:" + row.wholesale_organization_id + ":" + row.product_id,
      kind: "Product stock",
      reference: row.sku + " · " + row.name,
      status: "Available: " + available + " " + row.unit_of_measure,
      href: "/app/retailer/catalog",
    };
    return {
      record: {
        recordType: "product_stock",
        sourceId: source.id,
        product: {
          name: row.name,
          brand: row.brand_name || "",
          sku: row.sku,
          packSize: row.pack_size,
          unitOfMeasure: row.unit_of_measure,
          availableQuantity: available,
          availableFrom: row.wholesale_name,
        },
      },
      source,
    };
  }

  const onHand = Number(row.on_hand_quantity || 0);
  const reserved = Number(row.reserved_quantity || 0);
  const available = Math.max(0, onHand - reserved);
  const stock = {
    name: row.name,
    brand: row.brand_name || "",
    sku: row.sku,
    packSize: row.pack_size,
    unitOfMeasure: row.unit_of_measure,
    onHandQuantity: onHand,
    reservedQuantity: reserved,
    availableQuantity: available,
  };
  if (row.manufacturer_name) stock.manufacturer = row.manufacturer_name;
  const source = {
    id: "stock:" + row.product_id,
    kind: "Product stock",
    reference: row.sku + " · " + row.name,
    status: "Available: " + available + " " + row.unit_of_measure,
    href: businessType === "MANUFACTURER" ? "/app/manufacturer/stock" : "/app/wholesale/inventory",
  };

  return {
    record: { recordType: "product_stock", sourceId: source.id, product: stock },
    source,
  };
}

async function resolveStockQuestion(question, user) {
  const canReadStock = user.businessType === "MANUFACTURER"
    ? hasPermission(user, "inventory.manage")
    : user.businessType === "WHOLESALE"
      ? hasPermission(user, "inventory.read")
      : hasPermission(user, "catalog.read");
  if (!canReadStock) {
    return { directAnswer: "Your workspace role does not have permission to view product stock details." };
  }

  const terms = searchTerms(question);
  if (!terms.length) {
    return { directAnswer: "Please include a product name or SKU so I can look up the right stock record." };
  }

  const rows = await findStockRows(user, terms);
  const match = chooseProduct(rows, question, terms);
  if (match.ambiguous) {
    return { directAnswer: "I found more than one matching product. Please ask again with its exact SKU, and include the manufacturer or wholesaler if you know it." };
  }
  if (!match.row) {
    return { directAnswer: "I couldn't find a matching product in the stock or catalog available to your workspace. Check the product name or SKU and try again." };
  }

  const mapped = mapStockRecord(match.row, user.businessType);
  return { modelContext: mapped.record, sources: [mapped.source] };
}

function extractShipmentReference(question) {
  const match = String(question).match(shipmentReferencePattern);
  return match ? match[0].toUpperCase() : null;
}

async function findManufacturerShipments(organizationId, reference, latest) {
  const values = [organizationId];
  let condition = "";
  if (reference) {
    values.push(reference);
    condition = "AND (upper(s.shipment_number) = upper($2) OR upper(o.po_number) = upper($2))";
  }
  const result = await pool.query([
    "SELECT s.id, s.shipment_number, s.status, s.created_at, s.dispatched_at, s.delivered_at, s.received_at,",
    "s.estimated_delivery_date, o.po_number AS order_number",
    "FROM manufacturer_shipments s",
    "JOIN wholesale_purchase_orders o ON o.id = s.purchase_order_id",
    "WHERE s.manufacturer_organization_id = $1 " + condition,
    "ORDER BY s.created_at DESC LIMIT " + (latest ? "1" : "20"),
  ].join(" "), values);
  return result.rows.map((row) => ({ ...row, timelineKind: "manufacturer" }));
}

async function findWholesaleRetailerShipments(organizationId, reference, latest, organizationColumn) {
  const values = [organizationId];
  let condition = "";
  if (reference) {
    values.push(reference);
    condition = "AND (upper(s.shipment_number) = upper($2) OR upper(o.order_number) = upper($2))";
  }
  const result = await pool.query([
    "SELECT s.id, s.shipment_number, s.status, s.created_at, s.dispatched_at, s.delivered_at, s.received_at,",
    "s.estimated_delivery_date, o.order_number",
    "FROM wholesale_retailer_shipments s",
    "JOIN wholesale_retailer_orders o ON o.id = s.order_id",
    "WHERE s." + organizationColumn + " = $1 " + condition,
    "ORDER BY s.created_at DESC LIMIT " + (latest ? "1" : "20"),
  ].join(" "), values);
  return result.rows.map((row) => ({ ...row, timelineKind: "retailer" }));
}

async function loadManufacturerShipmentTimeline(shipmentId) {
  const [lines, events] = await Promise.all([
    pool.query([
      "SELECT product_name, sku, unit_of_measure, quantity, received_quantity",
      "FROM manufacturer_shipment_lines WHERE shipment_id = $1 ORDER BY created_at, id",
    ].join(" "), [shipmentId]),
    pool.query([
      "SELECT event_type, status, created_at FROM manufacturer_shipment_events",
      "WHERE shipment_id = $1 AND organization_id IN (",
      "SELECT manufacturer_organization_id FROM manufacturer_shipments WHERE id = $1",
      "UNION SELECT wholesale_organization_id FROM manufacturer_shipments WHERE id = $1",
      ") ORDER BY created_at, id",
    ].join(" "), [shipmentId]),
  ]);
  return {
    products: lines.rows.map((row) => ({
      name: row.product_name,
      sku: row.sku,
      quantity: Number(row.quantity),
      receivedQuantity: Number(row.received_quantity),
      unitOfMeasure: row.unit_of_measure,
    })),
    events: events.rows.map((row) => ({
      event: row.event_type,
      status: row.status,
      occurredAt: row.created_at,
    })),
  };
}

async function loadRetailerShipmentTimeline(shipmentId) {
  const [lines, events] = await Promise.all([
    pool.query([
      "SELECT product_name, sku, unit_of_measure, quantity",
      "FROM wholesale_retailer_shipment_lines WHERE shipment_id = $1 ORDER BY created_at, id",
    ].join(" "), [shipmentId]),
    pool.query([
      "SELECT event_type, status, created_at FROM wholesale_retailer_shipment_events",
      "WHERE shipment_id = $1 AND organization_id IN (",
      "SELECT wholesale_organization_id FROM wholesale_retailer_shipments WHERE id = $1",
      "UNION SELECT retailer_organization_id FROM wholesale_retailer_shipments WHERE id = $1",
      ") ORDER BY created_at, id",
    ].join(" "), [shipmentId]),
  ]);
  return {
    products: lines.rows.map((row) => ({
      name: row.product_name,
      sku: row.sku,
      quantity: Number(row.quantity),
      unitOfMeasure: row.unit_of_measure,
    })),
    events: events.rows.map((row) => ({
      event: row.event_type,
      status: row.status,
      occurredAt: row.created_at,
    })),
  };
}

async function loadShipmentRecord(shipment, user) {
  const timeline = shipment.timelineKind === "manufacturer"
    ? await loadManufacturerShipmentTimeline(shipment.id)
    : await loadRetailerShipmentTimeline(shipment.id);
  const modelContext = {
    recordType: "shipment_timeline",
    shipmentNumber: shipment.shipment_number,
    relatedOrderNumber: shipment.order_number,
    currentStatus: shipment.status,
    estimatedDeliveryDate: shipment.estimated_delivery_date,
    createdAt: shipment.created_at,
    dispatchedAt: shipment.dispatched_at,
    deliveredAt: shipment.delivered_at,
    receivedAt: shipment.received_at,
    products: timeline.products,
    events: timeline.events,
  };
  const isManufacturerShipment = shipment.timelineKind === "manufacturer";
  const href = isManufacturerShipment
    ? user.businessType === "MANUFACTURER" ? "/app/manufacturer/shipments" : "/app/wholesale/shipments"
    : user.businessType === "WHOLESALE" ? "/app/wholesale/retailer-orders" : "/app/retailer/orders";
  const source = {
    id: "shipment:" + shipment.timelineKind + ":" + shipment.id,
    kind: "Shipment timeline",
    reference: shipment.shipment_number,
    status: shipment.status.replaceAll("_", " "),
    href,
  };
  modelContext.sourceId = source.id;
  return { modelContext, source };
}

async function resolveShipmentQuestion(question, user) {
  if (!hasPermission(user, "shipments.read")) {
    return { directAnswer: "Your workspace role does not have permission to view shipment timelines." };
  }

  const reference = extractShipmentReference(question);
  const latest = latestPattern.test(question);
  if (!reference && !latest) {
    return { directAnswer: "Please include the shipment number (for example, SHP-…) or ask for your latest shipment so I can find the correct timeline." };
  }

  const organizationId = user.organization.id;
  let shipments = [];
  if (user.businessType === "MANUFACTURER") {
    shipments = await findManufacturerShipments(organizationId, reference, latest);
  } else if (user.businessType === "WHOLESALE") {
    const [incoming, outgoing] = await Promise.all([
      findManufacturerShipmentsForWholesale(organizationId, reference, latest),
      findWholesaleRetailerShipments(organizationId, reference, latest, "wholesale_organization_id"),
    ]);
    shipments = [...incoming, ...outgoing].sort((left, right) => new Date(right.created_at) - new Date(left.created_at));
  } else {
    shipments = await findWholesaleRetailerShipments(organizationId, reference, latest, "retailer_organization_id");
  }

  if (!shipments.length) {
    return { directAnswer: "I couldn't find that shipment in your workspace. Check the shipment or related order number and try again." };
  }
  if (!latest && shipments.length > 1) {
    return { directAnswer: "That reference matches more than one shipment. Please use the exact shipment number (SHP-…) to identify the timeline." };
  }

  const mapped = await loadShipmentRecord(shipments[0], user);
  return { modelContext: mapped.modelContext, sources: [mapped.source] };
}

async function findManufacturerShipmentsForWholesale(organizationId, reference, latest) {
  const values = [organizationId];
  let condition = "";
  if (reference) {
    values.push(reference);
    condition = "AND (upper(s.shipment_number) = upper($2) OR upper(o.po_number) = upper($2))";
  }
  const result = await pool.query([
    "SELECT s.id, s.shipment_number, s.status, s.created_at, s.dispatched_at, s.delivered_at, s.received_at,",
    "s.estimated_delivery_date, o.po_number AS order_number",
    "FROM manufacturer_shipments s",
    "JOIN wholesale_purchase_orders o ON o.id = s.purchase_order_id",
    "WHERE s.wholesale_organization_id = $1 " + condition,
    "ORDER BY s.created_at DESC LIMIT " + (latest ? "1" : "20"),
  ].join(" "), values);
  return result.rows.map((row) => ({ ...row, timelineKind: "manufacturer" }));
}

export async function resolveSpecificAssistantContext(question, user) {
  if (shipmentQuestionPattern.test(question)) return resolveShipmentQuestion(question, user);
  if (stockQuestionPattern.test(question)) return resolveStockQuestion(question, user);
  return null;
}
