import { randomUUID } from "node:crypto";
import { Router } from "express";
import { requireAuth } from "../../auth/session.js";
import { requirePermission } from "../../auth/permissions.js";
import { pool } from "../../db/pool.js";
import { inventoryTransferSchema, warehouseSchema } from "./warehouses.schemas.js";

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

function requireWholesale(request, response, next) {
  if (request.user.businessType !== "WHOLESALE") {
    return response.status(403).json({ error: "This area is available to Wholesale workspaces." });
  }
  return next();
}

function mapWarehouse(row) {
  const capacity = row.capacity_units === null ? null : Number(row.capacity_units);
  const used = Number(row.used_capacity_units || 0);
  return {
    id: row.id,
    name: row.name,
    addressLine1: row.address_line1,
    addressLine2: row.address_line2,
    city: row.city,
    state: row.state,
    postalCode: row.postal_code,
    capacityUnits: capacity,
    usedCapacityUnits: used,
    availableCapacityUnits: capacity === null ? null : Math.max(0, capacity - used),
    stockProductCount: Number(row.stock_product_count || 0),
    isActive: row.is_active,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

async function writeAudit(client, organizationId, actorUserId, action, entityId, details) {
  await client.query([
    "INSERT INTO audit_events (organization_id, actor_user_id, action, entity_type, entity_id, details)",
    "VALUES ($1, $2, $3, 'wholesale_warehouse', $4, $5::jsonb)",
  ].join(" "), [organizationId, actorUserId, action, entityId, JSON.stringify(details)]);
}

async function loadWarehouses(organizationId) {
  const result = await pool.query([
    "SELECT w.id, w.name, w.address_line1, w.address_line2, w.city, w.state, w.postal_code,",
    "w.capacity_units, w.is_active, w.created_at, w.updated_at,",
    "COALESCE(SUM(i.on_hand_quantity), 0)::int AS used_capacity_units,",
    "COUNT(i.product_id) FILTER (WHERE i.on_hand_quantity > 0)::int AS stock_product_count",
    "FROM wholesale_warehouses w",
    "LEFT JOIN wholesale_warehouse_inventory i ON i.wholesale_organization_id = w.organization_id AND i.warehouse_id = w.id",
    "WHERE w.organization_id = $1",
    "GROUP BY w.id ORDER BY w.is_active DESC, lower(w.name)",
  ].join(" "), [organizationId]);
  return result.rows.map(mapWarehouse);
}

router.param("warehouseId", validateUuidParam);
router.use(requireAuth, requireWholesale);

router.get("/wholesale/warehouses", requirePermission("warehouses.read"), async (request, response) => {
  response.json({ warehouses: await loadWarehouses(request.user.organization.id) });
});

router.get("/wholesale/inventory/movements", requirePermission("inventory.read"), async (request, response) => {
  const [result, retailerResult] = await Promise.all([pool.query([
    "SELECT mv.id, mv.transfer_reference, mv.movement_type, mv.quantity, mv.unit_of_measure, mv.note, mv.created_at,",
    "p.name AS product_name, p.sku, manufacturer.name AS manufacturer_name, actor.full_name AS actor_name,",
    "warehouse.name AS warehouse_name, paired_warehouse.name AS paired_warehouse_name",
    "FROM wholesale_warehouse_inventory_movements mv",
    "LEFT JOIN wholesale_warehouse_inventory_movements paired ON paired.transfer_reference = mv.transfer_reference AND paired.id <> mv.id AND paired.wholesale_organization_id = mv.wholesale_organization_id",
    "LEFT JOIN wholesale_warehouses warehouse ON warehouse.id = mv.warehouse_id AND warehouse.organization_id = mv.wholesale_organization_id",
    "LEFT JOIN wholesale_warehouses paired_warehouse ON paired_warehouse.id = paired.warehouse_id AND paired_warehouse.organization_id = paired.wholesale_organization_id",
    "JOIN manufacturer_products p ON p.id = mv.product_id AND p.organization_id = mv.manufacturer_organization_id",
    "JOIN organizations manufacturer ON manufacturer.id = mv.manufacturer_organization_id",
    "LEFT JOIN users actor ON actor.id = mv.actor_user_id",
    "WHERE mv.wholesale_organization_id = $1",
    "ORDER BY mv.created_at DESC, mv.id DESC LIMIT 100",
  ].join(" "), [request.user.organization.id]), pool.query([
    "SELECT mv.id, mv.order_id AS transfer_reference, mv.movement_type, mv.quantity, mv.unit_of_measure, mv.note, mv.created_at,",
    "p.name AS product_name, p.sku, manufacturer.name AS manufacturer_name, actor.full_name AS actor_name,",
    "warehouse.name AS warehouse_name, retailer.name AS retailer_name",
    "FROM wholesale_retailer_inventory_movements mv",
    "JOIN wholesale_warehouses warehouse ON warehouse.id = mv.warehouse_id AND warehouse.organization_id = mv.wholesale_organization_id",
    "JOIN manufacturer_products p ON p.id = mv.product_id AND p.organization_id = mv.manufacturer_organization_id",
    "JOIN organizations manufacturer ON manufacturer.id = mv.manufacturer_organization_id",
    "JOIN organizations retailer ON retailer.id = mv.retailer_organization_id",
    "LEFT JOIN users actor ON actor.id = mv.actor_user_id",
    "WHERE mv.wholesale_organization_id = $1 ORDER BY mv.created_at DESC, mv.id DESC LIMIT 100",
  ].join(" "), [request.user.organization.id])]);
  const warehouseMovements = result.rows.map((row) => {
    const isReceipt = row.movement_type === "RECEIPT";
    const isOutgoing = row.movement_type === "TRANSFER_OUT";
    const currentLocation = row.warehouse_name || "Unassigned stock";
    const pairedLocation = row.paired_warehouse_name || "Unassigned stock";
    return {
      id: row.id,
      reference: row.transfer_reference,
      movementType: row.movement_type,
      productName: row.product_name,
      sku: row.sku,
      manufacturerName: row.manufacturer_name,
      quantity: row.quantity,
      unitOfMeasure: row.unit_of_measure,
      fromLocation: isReceipt ? "Manufacturer delivery" : isOutgoing ? currentLocation : pairedLocation,
      toLocation: isReceipt ? currentLocation : isOutgoing ? pairedLocation : currentLocation,
      note: row.note,
      actorName: row.actor_name || "Team member",
      createdAt: row.created_at,
    };
  });
  const retailerMovements = retailerResult.rows.map((row) => {
    const isReservation = row.movement_type === "RESERVE";
    return {
      id: row.id,
      reference: row.transfer_reference,
      movementType: isReservation ? "RETAILER_RESERVE" : "RETAILER_DISPATCH",
      productName: row.product_name,
      sku: row.sku,
      manufacturerName: row.manufacturer_name,
      quantity: row.quantity,
      unitOfMeasure: row.unit_of_measure,
      fromLocation: isReservation ? "Available stock" : row.warehouse_name,
      toLocation: isReservation ? row.warehouse_name + " · reserved" : row.retailer_name,
      note: row.note,
      actorName: row.actor_name || "Team member",
      createdAt: row.created_at,
    };
  });
  response.json({ movements: [...warehouseMovements, ...retailerMovements]
    .sort((left, right) => new Date(right.createdAt).getTime() - new Date(left.createdAt).getTime())
    .slice(0, 100) });
});

router.post("/wholesale/warehouses", requirePermission("warehouses.manage"), async (request, response) => {
  const parsed = warehouseSchema.safeParse(request.body);
  if (!parsed.success) return response.status(400).json({ error: validationError(parsed) });
  const organizationId = request.user.organization.id;
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await client.query([
      "INSERT INTO wholesale_warehouses",
      "(organization_id, name, address_line1, address_line2, city, state, postal_code, capacity_units)",
      "VALUES ($1, $2, $3, $4, $5, $6, $7, $8)",
      "RETURNING id, name, address_line1, address_line2, city, state, postal_code, capacity_units, is_active, created_at, updated_at",
    ].join(" "), [organizationId, parsed.data.name, parsed.data.addressLine1, parsed.data.addressLine2, parsed.data.city, parsed.data.state, parsed.data.postalCode, parsed.data.capacityUnits]);
    const warehouse = result.rows[0];
    await writeAudit(client, organizationId, request.user.id, "WHOLESALE_WAREHOUSE_CREATED", warehouse.id, { name: warehouse.name, city: warehouse.city, capacityUnits: warehouse.capacity_units });
    await client.query("COMMIT");
    return response.status(201).json({ warehouse: mapWarehouse(warehouse) });
  } catch (error) {
    await client.query("ROLLBACK");
    if (error.code === "23505") return response.status(409).json({ error: "A warehouse with this name already exists in your workspace." });
    throw error;
  } finally {
    client.release();
  }
});

router.patch("/wholesale/warehouses/:warehouseId", requirePermission("warehouses.manage"), async (request, response) => {
  const parsed = warehouseSchema.safeParse(request.body);
  if (!parsed.success) return response.status(400).json({ error: validationError(parsed) });
  const organizationId = request.user.organization.id;
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const existingResult = await client.query([
      "SELECT id, name FROM wholesale_warehouses WHERE id = $1 AND organization_id = $2 FOR UPDATE",
    ].join(" "), [request.params.warehouseId, organizationId]);
    const existing = existingResult.rows[0];
    if (!existing) {
      await client.query("ROLLBACK");
      return response.status(404).json({ error: "That warehouse was not found in your workspace." });
    }
    const usedResult = await client.query([
      "SELECT COALESCE(SUM(on_hand_quantity), 0)::int AS used_capacity_units",
      "FROM wholesale_warehouse_inventory WHERE wholesale_organization_id = $1 AND warehouse_id = $2",
    ].join(" "), [organizationId, existing.id]);
    const used = Number(usedResult.rows[0].used_capacity_units);
    if (parsed.data.capacityUnits !== null && parsed.data.capacityUnits < used) {
      await client.query("ROLLBACK");
      return response.status(409).json({ error: "Capacity cannot be lower than the stock currently assigned to this warehouse." });
    }
    const result = await client.query([
      "UPDATE wholesale_warehouses SET name = $1, address_line1 = $2, address_line2 = $3, city = $4, state = $5, postal_code = $6, capacity_units = $7, updated_at = NOW()",
      "WHERE id = $8 AND organization_id = $9",
      "RETURNING id, name, address_line1, address_line2, city, state, postal_code, capacity_units, is_active, created_at, updated_at",
    ].join(" "), [parsed.data.name, parsed.data.addressLine1, parsed.data.addressLine2, parsed.data.city, parsed.data.state, parsed.data.postalCode, parsed.data.capacityUnits, existing.id, organizationId]);
    const warehouse = result.rows[0];
    await writeAudit(client, organizationId, request.user.id, "WHOLESALE_WAREHOUSE_UPDATED", warehouse.id, { name: warehouse.name, city: warehouse.city, capacityUnits: warehouse.capacity_units });
    await client.query("COMMIT");
    return response.json({ warehouse: mapWarehouse({ ...warehouse, used_capacity_units: used, stock_product_count: 0 }) });
  } catch (error) {
    await client.query("ROLLBACK");
    if (error.code === "23505") return response.status(409).json({ error: "A warehouse with this name already exists in your workspace." });
    throw error;
  } finally {
    client.release();
  }
});

router.post("/wholesale/inventory/transfers", requirePermission("inventory.manage"), async (request, response) => {
  const parsed = inventoryTransferSchema.safeParse(request.body);
  if (!parsed.success) return response.status(400).json({ error: validationError(parsed) });
  const organizationId = request.user.organization.id;
  const { manufacturerOrganizationId, productId, sourceWarehouseId, destinationWarehouseId, quantity, note } = parsed.data;
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const warehouseIds = [...new Set([sourceWarehouseId, destinationWarehouseId].filter(Boolean))];
    const warehouseResult = await client.query([
      "SELECT id, name, capacity_units, is_active FROM wholesale_warehouses",
      "WHERE organization_id = $1 AND id = ANY($2::uuid[]) ORDER BY id FOR UPDATE",
    ].join(" "), [organizationId, warehouseIds]);
    if (warehouseResult.rowCount !== warehouseIds.length) {
      await client.query("ROLLBACK");
      return response.status(404).json({ error: "Select warehouses from your own workspace." });
    }
    const warehousesById = new Map(warehouseResult.rows.map((warehouse) => [warehouse.id, warehouse]));
    const destination = warehousesById.get(destinationWarehouseId);
    const source = sourceWarehouseId ? warehousesById.get(sourceWarehouseId) : null;
    if (!destination.is_active || (source && !source.is_active)) {
      await client.query("ROLLBACK");
      return response.status(409).json({ error: "Stock can only be moved to or from active warehouses." });
    }

    const inventoryResult = await client.query([
      "SELECT product_name, sku, pack_size, unit_of_measure, on_hand_quantity FROM wholesale_inventory",
      "WHERE wholesale_organization_id = $1 AND manufacturer_organization_id = $2 AND product_id = $3 FOR UPDATE",
    ].join(" "), [organizationId, manufacturerOrganizationId, productId]);
    const aggregate = inventoryResult.rows[0];
    if (!aggregate) {
      await client.query("ROLLBACK");
      return response.status(404).json({ error: "This product has no received wholesale stock to move." });
    }
    const locationsResult = await client.query([
      "SELECT warehouse_id, on_hand_quantity, reserved_quantity FROM wholesale_warehouse_inventory",
      "WHERE wholesale_organization_id = $1 AND manufacturer_organization_id = $2 AND product_id = $3",
      "ORDER BY warehouse_id FOR UPDATE",
    ].join(" "), [organizationId, manufacturerOrganizationId, productId]);
    const locations = new Map(locationsResult.rows.map((row) => [row.warehouse_id, { onHand: Number(row.on_hand_quantity), reserved: Number(row.reserved_quantity || 0) }]));
    const unassignedOnHand = Number(aggregate.on_hand_quantity) - [...locations.values()].reduce((sum, value) => sum + value.onHand, 0);
    const sourceLocation = sourceWarehouseId ? locations.get(sourceWarehouseId) : null;
    const sourceAvailable = sourceWarehouseId ? Math.max(0, Number(sourceLocation?.onHand || 0) - Number(sourceLocation?.reserved || 0)) : unassignedOnHand;
    if (sourceAvailable < quantity) {
      await client.query("ROLLBACK");
      return response.status(409).json({ error: sourceWarehouseId ? "The source warehouse does not have enough stock." : "Unassigned stock does not have enough quantity to move." });
    }

    const destinationUsedResult = await client.query([
      "SELECT COALESCE(SUM(on_hand_quantity), 0)::int AS used_capacity_units FROM wholesale_warehouse_inventory",
      "WHERE wholesale_organization_id = $1 AND warehouse_id = $2",
    ].join(" "), [organizationId, destinationWarehouseId]);
    const destinationUsed = Number(destinationUsedResult.rows[0].used_capacity_units);
    if (destination.capacity_units !== null && destinationUsed + quantity > Number(destination.capacity_units)) {
      await client.query("ROLLBACK");
      return response.status(409).json({ error: "This transfer exceeds the destination warehouse capacity." });
    }

    const destinationBefore = Number(locations.get(destinationWarehouseId)?.onHand || 0);
    const destinationAfter = destinationBefore + quantity;
    await client.query([
      "INSERT INTO wholesale_warehouse_inventory",
      "(wholesale_organization_id, warehouse_id, manufacturer_organization_id, product_id, on_hand_quantity)",
      "VALUES ($1, $2, $3, $4, $5)",
      "ON CONFLICT (wholesale_organization_id, warehouse_id, manufacturer_organization_id, product_id)",
      "DO UPDATE SET on_hand_quantity = wholesale_warehouse_inventory.on_hand_quantity + EXCLUDED.on_hand_quantity, updated_at = NOW()",
    ].join(" "), [organizationId, destinationWarehouseId, manufacturerOrganizationId, productId, quantity]);
    const sourceOnHandBefore = sourceWarehouseId ? Number(sourceLocation?.onHand || 0) : unassignedOnHand;
    const sourceOnHandAfter = sourceOnHandBefore - quantity;
    if (sourceWarehouseId) {
      await client.query([
        "UPDATE wholesale_warehouse_inventory SET on_hand_quantity = $1, updated_at = NOW()",
        "WHERE wholesale_organization_id = $2 AND warehouse_id = $3 AND manufacturer_organization_id = $4 AND product_id = $5",
      ].join(" "), [sourceOnHandAfter, organizationId, sourceWarehouseId, manufacturerOrganizationId, productId]);
    }
    const transferReference = randomUUID();
    await client.query([
      "INSERT INTO wholesale_warehouse_inventory_movements",
      "(transfer_reference, wholesale_organization_id, warehouse_id, manufacturer_organization_id, product_id, actor_user_id, movement_type, quantity, quantity_before, quantity_after, unit_of_measure, note)",
      "VALUES ($1, $2, $3, $4, $5, $6, 'TRANSFER_OUT', $7, $8, $9, $10, $11)",
    ].join(" "), [transferReference, organizationId, sourceWarehouseId, manufacturerOrganizationId, productId, request.user.id, quantity, sourceOnHandBefore, sourceOnHandAfter, aggregate.unit_of_measure, note]);
    await client.query([
      "INSERT INTO wholesale_warehouse_inventory_movements",
      "(transfer_reference, wholesale_organization_id, warehouse_id, manufacturer_organization_id, product_id, actor_user_id, movement_type, quantity, quantity_before, quantity_after, unit_of_measure, note)",
      "VALUES ($1, $2, $3, $4, $5, $6, 'TRANSFER_IN', $7, $8, $9, $10, $11)",
    ].join(" "), [transferReference, organizationId, destinationWarehouseId, manufacturerOrganizationId, productId, request.user.id, quantity, destinationBefore, destinationAfter, aggregate.unit_of_measure, note]);
    await client.query([
      "INSERT INTO audit_events (organization_id, actor_user_id, action, entity_type, entity_id, details)",
      "VALUES ($1, $2, 'WHOLESALE_INVENTORY_TRANSFERRED', 'manufacturer_product', $3, $4::jsonb)",
    ].join(" "), [organizationId, request.user.id, productId, JSON.stringify({ quantity, unitOfMeasure: aggregate.unit_of_measure, source: source?.name || "Unassigned stock", destination: destination.name, transferReference })]);
    await client.query("COMMIT");
    return response.json({ transfer: { reference: transferReference, quantity, unitOfMeasure: aggregate.unit_of_measure, source: source?.name || "Unassigned stock", destination: destination.name } });
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
});

export default router;
