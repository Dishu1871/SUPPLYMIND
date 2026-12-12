import { Router } from "express";
import { requireAuth } from "../../auth/session.js";
import { hasPermission } from "../../auth/permissions.js";
import { pool } from "../../db/pool.js";

const router = Router();

function stepsFor(businessType, row) {
  if (businessType === "MANUFACTURER") {
    return [
      { key: "product", completed: row.has_product },
      { key: "stock", completed: row.has_stock },
      { key: "wholesaler", completed: row.has_wholesaler },
    ];
  }

  if (businessType === "WHOLESALE") {
    return [
      { key: "manufacturer", completed: row.has_manufacturer },
      { key: "warehouse", completed: row.has_warehouse },
      { key: "stock", completed: row.has_stock },
      { key: "retailer", completed: row.has_retailer },
    ];
  }

  if (businessType === "RETAILER") {
    return [
      { key: "wholesaler", completed: row.has_wholesaler },
      { key: "first_order", completed: row.has_order },
    ];
  }

  return [];
}

function mapDashboardRow(row, kind, href) {
  return {
    id: kind + ":" + row.id,
    kind,
    reference: row.reference,
    counterpartName: row.counterpart_name,
    status: row.status,
    updatedAt: row.updated_at,
    href,
  };
}

function newestFirst(rows, limit = 6) {
  return rows.sort((left, right) => new Date(right.updatedAt) - new Date(left.updatedAt)).slice(0, limit);
}

async function manufacturerOverview(organizationId, user) {
  const canCatalog = hasPermission(user, "catalog.read");
  const canInventory = hasPermission(user, "inventory.manage");
  const canOrders = hasPermission(user, "purchase_orders.read");
  const canReviewOrders = hasPermission(user, "purchase_orders.manage");
  const canShipments = hasPermission(user, "shipments.read");
  const [statsResult, attentionResult, orderActivityResult, shipmentActivityResult] = await Promise.all([
    pool.query([
      "SELECT",
      "(SELECT COUNT(*)::int FROM manufacturer_products WHERE organization_id = $1 AND is_active = TRUE) AS active_products,",
      "(SELECT COALESCE(SUM(GREATEST(on_hand_quantity - reserved_quantity, 0)), 0)::numeric FROM manufacturer_inventory WHERE organization_id = $1) AS available_units,",
      "(SELECT COUNT(*)::int FROM wholesale_purchase_orders WHERE manufacturer_organization_id = $1 AND status = 'SUBMITTED') AS orders_to_review,",
      "(SELECT COUNT(*)::int FROM manufacturer_shipments WHERE manufacturer_organization_id = $1 AND status <> 'RECEIVED') AS shipments_in_progress",
    ].join(" "), [organizationId]),
    canReviewOrders ? pool.query([
      "SELECT po.id, po.po_number AS reference, po.status, po.updated_at, o.name AS counterpart_name",
      "FROM wholesale_purchase_orders po JOIN organizations o ON o.id = po.wholesale_organization_id",
      "WHERE po.manufacturer_organization_id = $1 AND po.status = 'SUBMITTED'",
      "ORDER BY po.created_at ASC LIMIT 5",
    ].join(" "), [organizationId]) : Promise.resolve({ rows: [] }),
    canOrders ? pool.query([
      "SELECT po.id, po.po_number AS reference, po.status, po.updated_at, o.name AS counterpart_name",
      "FROM wholesale_purchase_orders po JOIN organizations o ON o.id = po.wholesale_organization_id",
      "WHERE po.manufacturer_organization_id = $1 ORDER BY po.updated_at DESC LIMIT 6",
    ].join(" "), [organizationId]) : Promise.resolve({ rows: [] }),
    canShipments ? pool.query([
      "SELECT s.id, s.shipment_number AS reference, s.status, s.updated_at, o.name AS counterpart_name",
      "FROM manufacturer_shipments s JOIN organizations o ON o.id = s.wholesale_organization_id",
      "WHERE s.manufacturer_organization_id = $1 ORDER BY s.updated_at DESC LIMIT 6",
    ].join(" "), [organizationId]) : Promise.resolve({ rows: [] }),
  ]);
  const counts = statsResult.rows[0];
  const metrics = {};
  if (canCatalog) metrics.activeProducts = Number(counts.active_products);
  if (canInventory) metrics.availableUnits = Number(counts.available_units);
  if (canOrders) metrics.ordersToReview = Number(counts.orders_to_review);
  if (canShipments) metrics.shipmentsInProgress = Number(counts.shipments_in_progress);

  return {
    metrics,
    attention: attentionResult.rows.map((row) => mapDashboardRow(row, "PURCHASE_ORDER", "/app/manufacturer/purchase-orders")),
    activity: newestFirst([
      ...orderActivityResult.rows.map((row) => mapDashboardRow(row, "PURCHASE_ORDER", "/app/manufacturer/purchase-orders")),
      ...shipmentActivityResult.rows.map((row) => mapDashboardRow(row, "MANUFACTURER_SHIPMENT", "/app/manufacturer/shipments")),
    ]),
  };
}

async function wholesaleOverview(organizationId, user) {
  const canPurchaseOrders = hasPermission(user, "purchase_orders.read");
  const canShipments = hasPermission(user, "shipments.read");
  const canReceiveShipments = hasPermission(user, "purchase_orders.receive");
  const canInventory = hasPermission(user, "inventory.read");
  const canRetailerOrders = hasPermission(user, "retailer_orders.read");
  const canReviewRetailerOrders = hasPermission(user, "retailer_orders.manage");
  const [statsResult, retailerAttentionResult, shipmentAttentionResult, supplierActivityResult, shipmentActivityResult, retailerActivityResult, retailerShipmentActivityResult] = await Promise.all([
    pool.query([
      "SELECT",
      "(SELECT COUNT(*)::int FROM wholesale_purchase_orders WHERE wholesale_organization_id = $1 AND status = 'SUBMITTED') AS supplier_orders,",
      "(SELECT COUNT(*)::int FROM manufacturer_shipments WHERE wholesale_organization_id = $1 AND status <> 'RECEIVED') AS incoming_shipments,",
      "(SELECT GREATEST(COALESCE(SUM(i.on_hand_quantity), 0) - COALESCE((SELECT SUM(wi.reserved_quantity) FROM wholesale_warehouse_inventory wi WHERE wi.wholesale_organization_id = $1), 0), 0)::numeric FROM wholesale_inventory i WHERE i.wholesale_organization_id = $1) AS available_units,",
      "(SELECT COUNT(*)::int FROM wholesale_retailer_orders WHERE wholesale_organization_id = $1 AND status = 'SUBMITTED') AS retailer_orders_to_review",
    ].join(" "), [organizationId]),
    canReviewRetailerOrders ? pool.query([
      "SELECT o.id, o.order_number AS reference, o.status, o.updated_at, r.name AS counterpart_name",
      "FROM wholesale_retailer_orders o JOIN organizations r ON r.id = o.retailer_organization_id",
      "WHERE o.wholesale_organization_id = $1 AND o.status = 'SUBMITTED'",
      "ORDER BY o.created_at ASC LIMIT 5",
    ].join(" "), [organizationId]) : Promise.resolve({ rows: [] }),
    canReceiveShipments ? pool.query([
      "SELECT s.id, s.shipment_number AS reference, s.status, s.updated_at, m.name AS counterpart_name",
      "FROM manufacturer_shipments s JOIN organizations m ON m.id = s.manufacturer_organization_id",
      "WHERE s.wholesale_organization_id = $1 AND s.status IN ('DELIVERED', 'PARTIALLY_RECEIVED')",
      "ORDER BY s.updated_at ASC LIMIT 5",
    ].join(" "), [organizationId]) : Promise.resolve({ rows: [] }),
    canPurchaseOrders ? pool.query([
      "SELECT po.id, po.po_number AS reference, po.status, po.updated_at, m.name AS counterpart_name",
      "FROM wholesale_purchase_orders po JOIN organizations m ON m.id = po.manufacturer_organization_id",
      "WHERE po.wholesale_organization_id = $1 ORDER BY po.updated_at DESC LIMIT 6",
    ].join(" "), [organizationId]) : Promise.resolve({ rows: [] }),
    canShipments ? pool.query([
      "SELECT s.id, s.shipment_number AS reference, s.status, s.updated_at, m.name AS counterpart_name",
      "FROM manufacturer_shipments s JOIN organizations m ON m.id = s.manufacturer_organization_id",
      "WHERE s.wholesale_organization_id = $1 ORDER BY s.updated_at DESC LIMIT 6",
    ].join(" "), [organizationId]) : Promise.resolve({ rows: [] }),
    canRetailerOrders ? pool.query([
      "SELECT o.id, o.order_number AS reference, o.status, o.updated_at, r.name AS counterpart_name",
      "FROM wholesale_retailer_orders o JOIN organizations r ON r.id = o.retailer_organization_id",
      "WHERE o.wholesale_organization_id = $1 ORDER BY o.updated_at DESC LIMIT 6",
    ].join(" "), [organizationId]) : Promise.resolve({ rows: [] }),
    canRetailerOrders ? pool.query([
      "SELECT s.id, s.shipment_number AS reference, s.status, s.updated_at, r.name AS counterpart_name",
      "FROM wholesale_retailer_shipments s JOIN organizations r ON r.id = s.retailer_organization_id",
      "WHERE s.wholesale_organization_id = $1 ORDER BY s.updated_at DESC LIMIT 6",
    ].join(" "), [organizationId]) : Promise.resolve({ rows: [] }),
  ]);
  const counts = statsResult.rows[0];
  const metrics = {};
  if (canPurchaseOrders) metrics.supplierOrders = Number(counts.supplier_orders);
  if (canShipments) metrics.incomingShipments = Number(counts.incoming_shipments);
  if (canInventory) metrics.availableUnits = Number(counts.available_units);
  if (canRetailerOrders) metrics.retailerOrdersToReview = Number(counts.retailer_orders_to_review);

  return {
    metrics,
    attention: [
      ...retailerAttentionResult.rows.map((row) => mapDashboardRow(row, "RETAILER_ORDER", "/app/wholesale/retailer-orders")),
      ...shipmentAttentionResult.rows.map((row) => mapDashboardRow(row, "INCOMING_SHIPMENT", "/app/wholesale/shipments")),
    ].sort((left, right) => new Date(left.updatedAt) - new Date(right.updatedAt)).slice(0, 6),
    activity: newestFirst([
      ...supplierActivityResult.rows.map((row) => mapDashboardRow(row, "SUPPLIER_ORDER", "/app/wholesale/purchase-orders")),
      ...shipmentActivityResult.rows.map((row) => mapDashboardRow(row, "INCOMING_SHIPMENT", "/app/wholesale/shipments")),
      ...retailerActivityResult.rows.map((row) => mapDashboardRow(row, "RETAILER_ORDER", "/app/wholesale/retailer-orders")),
      ...retailerShipmentActivityResult.rows.map((row) => mapDashboardRow(row, "RETAILER_SHIPMENT", "/app/wholesale/retailer-orders")),
    ]),
  };
}

async function retailerOverview(organizationId, user) {
  const canConfirmReceipts = hasPermission(user, "orders.manage");
  const [statsResult, orderAttentionResult, receiptAttentionResult, activityResult] = await Promise.all([
    pool.query([
      "SELECT",
      "(SELECT COUNT(*)::int FROM wholesale_retailer_orders WHERE retailer_organization_id = $1) AS orders,",
      "(SELECT COUNT(*)::int FROM wholesale_retailer_orders WHERE retailer_organization_id = $1 AND status = 'SUBMITTED') AS awaiting_response,",
      "(SELECT COUNT(*)::int FROM wholesale_retailer_shipments WHERE retailer_organization_id = $1 AND status IN ('DISPATCHED', 'IN_TRANSIT', 'DELIVERED')) AS in_delivery,",
      "(SELECT COUNT(*)::int FROM wholesale_retailer_connections WHERE retailer_organization_id = $1 AND status = 'ACTIVE') AS connected_wholesalers",
    ].join(" "), [organizationId]),
    pool.query([
      "SELECT o.id, o.order_number AS reference, o.status, o.updated_at, w.name AS counterpart_name",
      "FROM wholesale_retailer_orders o JOIN organizations w ON w.id = o.wholesale_organization_id",
      "WHERE o.retailer_organization_id = $1 AND o.status = 'SUBMITTED'",
      "ORDER BY o.created_at ASC LIMIT 5",
    ].join(" "), [organizationId]),
    canConfirmReceipts ? pool.query([
      "SELECT s.id, s.shipment_number AS reference, s.status, s.updated_at, w.name AS counterpart_name",
      "FROM wholesale_retailer_shipments s JOIN organizations w ON w.id = s.wholesale_organization_id",
      "WHERE s.retailer_organization_id = $1 AND s.status = 'DELIVERED'",
      "ORDER BY s.updated_at ASC LIMIT 5",
    ].join(" "), [organizationId]) : Promise.resolve({ rows: [] }),
    pool.query([
      "SELECT o.id, o.order_number, o.status AS order_status, o.updated_at AS order_updated_at, w.name AS counterpart_name,",
      "s.id AS shipment_id, s.shipment_number, s.status AS shipment_status, s.updated_at AS shipment_updated_at",
      "FROM wholesale_retailer_orders o JOIN organizations w ON w.id = o.wholesale_organization_id",
      "LEFT JOIN wholesale_retailer_shipments s ON s.order_id = o.id",
      "WHERE o.retailer_organization_id = $1",
      "ORDER BY GREATEST(o.updated_at, COALESCE(s.updated_at, o.updated_at)) DESC LIMIT 6",
    ].join(" "), [organizationId]),
  ]);
  const counts = statsResult.rows[0];
  const activity = activityResult.rows.map((row) => {
    const hasShipmentUpdate = row.shipment_id && new Date(row.shipment_updated_at) >= new Date(row.order_updated_at);
    return mapDashboardRow({
      id: hasShipmentUpdate ? row.shipment_id : row.id,
      reference: hasShipmentUpdate ? row.shipment_number : row.order_number,
      status: hasShipmentUpdate ? row.shipment_status : row.order_status,
      updated_at: hasShipmentUpdate ? row.shipment_updated_at : row.order_updated_at,
      counterpart_name: row.counterpart_name,
    }, hasShipmentUpdate ? "RETAILER_DELIVERY" : "RETAILER_ORDER", "/app/retailer/orders");
  });

  return {
    metrics: {
      orders: Number(counts.orders),
      awaitingResponse: Number(counts.awaiting_response),
      inDelivery: Number(counts.in_delivery),
      connectedWholesalers: Number(counts.connected_wholesalers),
    },
    attention: [
      ...orderAttentionResult.rows.map((row) => mapDashboardRow(row, "RETAILER_ORDER_WAITING", "/app/retailer/orders")),
      ...receiptAttentionResult.rows.map((row) => mapDashboardRow(row, "RETAILER_RECEIPT", "/app/retailer/orders")),
    ].sort((left, right) => new Date(left.updatedAt) - new Date(right.updatedAt)).slice(0, 6),
    activity: newestFirst(activity),
  };
}

router.get("/setup", requireAuth, async (request, response) => {
  const organizationId = request.user.organization.id;
  let result;

  if (request.user.businessType === "MANUFACTURER") {
    result = await pool.query([
      "SELECT",
      "EXISTS (SELECT 1 FROM manufacturer_products WHERE organization_id = $1) AS has_product,",
      "EXISTS (SELECT 1 FROM manufacturer_stock_movements WHERE organization_id = $1 AND movement_type = 'INCREASE') AS has_stock,",
      "EXISTS (SELECT 1 FROM supplier_connections WHERE manufacturer_organization_id = $1 AND status = 'ACTIVE') AS has_wholesaler",
    ].join(" "), [organizationId]);
  } else if (request.user.businessType === "WHOLESALE") {
    result = await pool.query([
      "SELECT",
      "EXISTS (SELECT 1 FROM supplier_connections WHERE wholesale_organization_id = $1 AND status = 'ACTIVE') AS has_manufacturer,",
      "EXISTS (SELECT 1 FROM wholesale_warehouses WHERE organization_id = $1 AND is_active = TRUE) AS has_warehouse,",
      "EXISTS (SELECT 1 FROM wholesale_warehouse_inventory_movements WHERE wholesale_organization_id = $1 AND movement_type = 'RECEIPT') AS has_stock,",
      "EXISTS (SELECT 1 FROM wholesale_retailer_connections WHERE wholesale_organization_id = $1 AND status = 'ACTIVE') AS has_retailer",
    ].join(" "), [organizationId]);
  } else if (request.user.businessType === "RETAILER") {
    result = await pool.query([
      "SELECT",
      "EXISTS (SELECT 1 FROM wholesale_retailer_connections WHERE retailer_organization_id = $1 AND status = 'ACTIVE') AS has_wholesaler,",
      "EXISTS (SELECT 1 FROM wholesale_retailer_orders WHERE retailer_organization_id = $1) AS has_order",
    ].join(" "), [organizationId]);
  } else {
    return response.status(403).json({ error: "Workspace setup is not available for this account." });
  }

  const steps = stepsFor(request.user.businessType, result.rows[0]);
  response.json({
    setup: {
      businessType: request.user.businessType,
      steps,
      completedCount: steps.filter((step) => step.completed).length,
      totalCount: steps.length,
    },
  });
});

export async function getWorkspaceOverview(organizationId, user) {
  let overview;
  if (user.businessType === "MANUFACTURER") overview = await manufacturerOverview(organizationId, user);
  else if (user.businessType === "WHOLESALE") overview = await wholesaleOverview(organizationId, user);
  else if (user.businessType === "RETAILER") overview = await retailerOverview(organizationId, user);
  else throw new Error("Overview is not available for this account.");
  return { businessType: user.businessType, ...overview };
}

router.get("/overview", requireAuth, async (request, response) => {
  if (!["MANUFACTURER", "WHOLESALE", "RETAILER"].includes(request.user.businessType)) {
    return response.status(403).json({ error: "Overview is not available for this account." });
  }
  const overview = await getWorkspaceOverview(request.user.organization.id, request.user);
  response.json({ overview });
});

export default router;
