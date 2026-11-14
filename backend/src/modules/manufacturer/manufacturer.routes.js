import { Router } from "express";
import { pool } from "../../db/pool.js";
import { requireAuth } from "../../auth/session.js";
import { requirePermission } from "../../auth/permissions.js";
import {
  createBrandSchema,
  createProductSchema,
  productStatusSchema,
  stockAdjustmentSchema,
  updateBrandSchema,
  updateProductSchema,
} from "./manufacturer.schemas.js";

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

function requireManufacturer(request, response, next) {
  if (request.user.businessType !== "MANUFACTURER") {
    return response.status(403).json({ error: "This area is available to manufacturer workspaces." });
  }
  return next();
}

function handleUniqueError(error, response) {
  if (error.code !== "23505") return false;
  if (error.constraint === "manufacturer_brands_org_name_idx") {
    response.status(409).json({ error: "A brand with this name already exists in your workspace." });
  } else if (error.constraint === "manufacturer_products_org_sku_idx") {
    response.status(409).json({ error: "That SKU is already used in your product catalog." });
  } else if (error.constraint === "manufacturer_products_org_barcode_idx") {
    response.status(409).json({ error: "That barcode is already used in your product catalog." });
  } else {
    response.status(409).json({ error: "This record conflicts with an existing record in your workspace." });
  }
  return true;
}

router.use(requireAuth, requireManufacturer);
router.param("brandId", validateUuidParam);
router.param("productId", validateUuidParam);

router.get("/brands", requirePermission("catalog.read"), async (request, response) => {
  const result = await pool.query([
    "SELECT b.id, b.name, b.created_at, COUNT(p.id)::int AS product_count",
    "FROM manufacturer_brands b",
    "LEFT JOIN manufacturer_products p ON p.brand_id = b.id AND p.organization_id = b.organization_id AND p.is_active = TRUE",
    "WHERE b.organization_id = $1",
    "GROUP BY b.id",
    "ORDER BY lower(b.name)",
  ].join(" "), [request.user.organization.id]);

  response.json({
    brands: result.rows.map((row) => ({
      id: row.id,
      name: row.name,
      productCount: row.product_count,
      createdAt: row.created_at,
    })),
  });
});

router.post("/brands", requirePermission("catalog.manage"), async (request, response) => {
  const parsed = createBrandSchema.safeParse(request.body);
  if (!parsed.success) return response.status(400).json({ error: validationError(parsed) });

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await client.query([
      "INSERT INTO manufacturer_brands (organization_id, name)",
      "VALUES ($1, $2)",
      "RETURNING id, name, created_at",
    ].join(" "), [request.user.organization.id, parsed.data.name]);
    const brand = result.rows[0];
    await client.query([
      "INSERT INTO audit_events (organization_id, actor_user_id, action, entity_type, entity_id, details)",
      "VALUES ($1, $2, 'MANUFACTURER_BRAND_CREATED', 'manufacturer_brand', $3, $4::jsonb)",
    ].join(" "), [request.user.organization.id, request.user.id, brand.id, JSON.stringify({ name: brand.name })]);
    await client.query("COMMIT");
    return response.status(201).json({ brand: { id: brand.id, name: brand.name, productCount: 0, createdAt: brand.created_at } });
  } catch (error) {
    await client.query("ROLLBACK");
    if (handleUniqueError(error, response)) return;
    throw error;
  } finally {
    client.release();
  }
});

router.patch("/brands/:brandId", requirePermission("catalog.manage"), async (request, response) => {
  const parsed = updateBrandSchema.safeParse(request.body);
  if (!parsed.success) return response.status(400).json({ error: validationError(parsed) });
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await client.query([
      "UPDATE manufacturer_brands SET name = $1, updated_at = NOW()",
      "WHERE id = $2 AND organization_id = $3",
      "RETURNING id, name, created_at",
    ].join(" "), [parsed.data.name, request.params.brandId, request.user.organization.id]);
    if (!result.rows[0]) {
      await client.query("ROLLBACK");
      return response.status(404).json({ error: "That brand was not found in your workspace." });
    }
    const brand = result.rows[0];
    await client.query([
      "INSERT INTO audit_events (organization_id, actor_user_id, action, entity_type, entity_id, details)",
      "VALUES ($1, $2, 'MANUFACTURER_BRAND_UPDATED', 'manufacturer_brand', $3, $4::jsonb)",
    ].join(" "), [request.user.organization.id, request.user.id, brand.id, JSON.stringify({ name: brand.name })]);
    await client.query("COMMIT");
    return response.json({ brand: { id: brand.id, name: brand.name, createdAt: brand.created_at } });
  } catch (error) {
    await client.query("ROLLBACK");
    if (handleUniqueError(error, response)) return;
    throw error;
  } finally {
    client.release();
  }
});

router.get("/products", requirePermission("catalog.read"), async (request, response) => {
  const includeArchived = request.query.includeArchived === "true";
  const search = typeof request.query.search === "string" ? request.query.search.trim().slice(0, 100) : "";
  const result = await pool.query([
    "SELECT p.id, p.brand_id, b.name AS brand_name, p.sku, p.name, p.description,",
    "p.pack_size, p.unit_of_measure, p.barcode, p.is_active, p.created_at, p.updated_at,",
    "COALESCE(i.on_hand_quantity, 0)::int AS on_hand_quantity,",
    "COALESCE(i.reserved_quantity, 0)::int AS reserved_quantity",
    "FROM manufacturer_products p",
    "JOIN manufacturer_brands b ON b.id = p.brand_id AND b.organization_id = p.organization_id",
    "LEFT JOIN manufacturer_inventory i ON i.product_id = p.id AND i.organization_id = p.organization_id",
    "WHERE p.organization_id = $1",
    "AND ($2::boolean OR p.is_active = TRUE)",
    "AND ($3 = '' OR p.name ILIKE '%' || $3 || '%' OR p.sku ILIKE '%' || $3 || '%' OR b.name ILIKE '%' || $3 || '%')",
    "ORDER BY p.is_active DESC, lower(p.name)",
  ].join(" "), [request.user.organization.id, includeArchived, search]);

  response.json({ products: result.rows.map(mapProduct) });
});

router.post("/products", requirePermission("catalog.manage"), async (request, response) => {
  const parsed = createProductSchema.safeParse(request.body);
  if (!parsed.success) return response.status(400).json({ error: validationError(parsed) });

  const organizationId = request.user.organization.id;
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const productResult = await client.query([
      "INSERT INTO manufacturer_products (organization_id, brand_id, sku, name, description, pack_size, unit_of_measure, barcode)",
      "VALUES ($1, $2, $3, $4, $5, $6, $7, $8)",
      "RETURNING id, brand_id, sku, name, description, pack_size, unit_of_measure, barcode, is_active, created_at, updated_at",
    ].join(" "), [
      organizationId,
      parsed.data.brandId,
      parsed.data.sku,
      parsed.data.name,
      parsed.data.description,
      parsed.data.packSize,
      parsed.data.unitOfMeasure,
      parsed.data.barcode,
    ]);
    const product = productResult.rows[0];
    await client.query(
      "INSERT INTO manufacturer_inventory (organization_id, product_id) VALUES ($1, $2)",
      [organizationId, product.id],
    );
    const brandResult = await client.query(
      "SELECT name FROM manufacturer_brands WHERE id = $1 AND organization_id = $2",
      [product.brand_id, organizationId],
    );
    await client.query([
      "INSERT INTO audit_events (organization_id, actor_user_id, action, entity_type, entity_id, details)",
      "VALUES ($1, $2, 'MANUFACTURER_PRODUCT_CREATED', 'manufacturer_product', $3, $4::jsonb)",
    ].join(" "), [organizationId, request.user.id, product.id, JSON.stringify({ sku: product.sku, name: product.name })]);
    await client.query("COMMIT");
    return response.status(201).json({ product: { ...mapProduct(product), brandName: brandResult.rows[0]?.name ?? "", onHandQuantity: 0 } });
  } catch (error) {
    await client.query("ROLLBACK");
    if (handleUniqueError(error, response)) return;
    if (error.code === "23503") return response.status(400).json({ error: "Choose a brand from your workspace." });
    throw error;
  } finally {
    client.release();
  }
});

router.patch("/products/:productId", requirePermission("catalog.manage"), async (request, response) => {
  const parsed = updateProductSchema.safeParse(request.body);
  if (!parsed.success) return response.status(400).json({ error: validationError(parsed) });
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await client.query([
      "UPDATE manufacturer_products SET brand_id = $1, sku = $2, name = $3, description = $4,",
      "pack_size = $5, barcode = $6, updated_at = NOW()",
      "WHERE id = $7 AND organization_id = $8 AND is_active = TRUE",
      "RETURNING id, brand_id, sku, name, description, pack_size, unit_of_measure, barcode, is_active, created_at, updated_at",
    ].join(" "), [
      parsed.data.brandId,
      parsed.data.sku,
      parsed.data.name,
      parsed.data.description,
      parsed.data.packSize,
      parsed.data.barcode,
      request.params.productId,
      request.user.organization.id,
    ]);
    if (!result.rows[0]) {
      await client.query("ROLLBACK");
      return response.status(404).json({ error: "That active product was not found in your workspace." });
    }
    const product = result.rows[0];
    const [inventory, brand] = await Promise.all([
      client.query(
      "SELECT on_hand_quantity FROM manufacturer_inventory WHERE organization_id = $1 AND product_id = $2",
      [request.user.organization.id, product.id],
      ),
      client.query(
        "SELECT name FROM manufacturer_brands WHERE id = $1 AND organization_id = $2",
        [product.brand_id, request.user.organization.id],
      ),
    ]);
    await client.query([
      "INSERT INTO audit_events (organization_id, actor_user_id, action, entity_type, entity_id, details)",
      "VALUES ($1, $2, 'MANUFACTURER_PRODUCT_UPDATED', 'manufacturer_product', $3, $4::jsonb)",
    ].join(" "), [request.user.organization.id, request.user.id, product.id, JSON.stringify({ sku: product.sku, name: product.name })]);
    await client.query("COMMIT");
    return response.json({ product: { ...mapProduct(product), brandName: brand.rows[0]?.name ?? "", onHandQuantity: inventory.rows[0]?.on_hand_quantity ?? 0 } });
  } catch (error) {
    await client.query("ROLLBACK");
    if (handleUniqueError(error, response)) return;
    if (error.code === "23503") return response.status(400).json({ error: "Choose a brand from your workspace." });
    throw error;
  } finally {
    client.release();
  }
});

router.patch("/products/:productId/status", requirePermission("catalog.manage"), async (request, response) => {
  const parsed = productStatusSchema.safeParse(request.body);
  if (!parsed.success) return response.status(400).json({ error: validationError(parsed) });
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await client.query([
      "UPDATE manufacturer_products SET is_active = $1, updated_at = NOW()",
      "WHERE id = $2 AND organization_id = $3",
      "RETURNING id, is_active",
    ].join(" "), [parsed.data.isActive, request.params.productId, request.user.organization.id]);
    if (!result.rows[0]) {
      await client.query("ROLLBACK");
      return response.status(404).json({ error: "That product was not found in your workspace." });
    }
    await client.query([
      "INSERT INTO audit_events (organization_id, actor_user_id, action, entity_type, entity_id, details)",
      "VALUES ($1, $2, $3, 'manufacturer_product', $4, '{}'::jsonb)",
    ].join(" "), [request.user.organization.id, request.user.id, parsed.data.isActive ? "MANUFACTURER_PRODUCT_RESTORED" : "MANUFACTURER_PRODUCT_ARCHIVED", result.rows[0].id]);
    await client.query("COMMIT");
    return response.json({ product: { id: result.rows[0].id, isActive: result.rows[0].is_active } });
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
});

router.get("/stock", requirePermission("catalog.read"), async (request, response) => {
  const organizationId = request.user.organization.id;
  const [products, movements, summary] = await Promise.all([
    pool.query([
      "SELECT p.id, p.brand_id, b.name AS brand_name, p.sku, p.name, p.description,",
      "p.pack_size, p.unit_of_measure, p.barcode, p.is_active, p.created_at, p.updated_at,",
      "COALESCE(i.on_hand_quantity, 0)::int AS on_hand_quantity,",
      "COALESCE(i.reserved_quantity, 0)::int AS reserved_quantity",
      "FROM manufacturer_products p",
      "JOIN manufacturer_brands b ON b.id = p.brand_id AND b.organization_id = p.organization_id",
      "LEFT JOIN manufacturer_inventory i ON i.product_id = p.id AND i.organization_id = p.organization_id",
      "WHERE p.organization_id = $1 AND p.is_active = TRUE",
      "ORDER BY lower(p.name)",
    ].join(" "), [organizationId]),
    pool.query([
      "SELECT m.id, m.product_id, p.name AS product_name, p.sku, b.name AS brand_name,",
      "m.movement_type, m.quantity, m.quantity_before, m.quantity_after, m.unit_of_measure,",
      "m.reason, m.created_at, u.full_name AS actor_name",
      "FROM manufacturer_stock_movements m",
      "JOIN manufacturer_products p ON p.id = m.product_id AND p.organization_id = m.organization_id",
      "JOIN manufacturer_brands b ON b.id = p.brand_id AND b.organization_id = p.organization_id",
      "LEFT JOIN users u ON u.id = m.actor_user_id",
      "WHERE m.organization_id = $1",
      "ORDER BY m.created_at DESC LIMIT 100",
    ].join(" "), [organizationId]),
    pool.query([
      "SELECT COUNT(*)::int AS active_product_count,",
      "COUNT(*) FILTER (WHERE COALESCE(i.on_hand_quantity, 0) > 0)::int AS products_with_stock,",
      "COUNT(*) FILTER (WHERE COALESCE(i.on_hand_quantity, 0) - COALESCE(i.reserved_quantity, 0) > 0)::int AS products_with_available_stock",
      "FROM manufacturer_products p",
      "LEFT JOIN manufacturer_inventory i ON i.product_id = p.id AND i.organization_id = p.organization_id",
      "WHERE p.organization_id = $1 AND p.is_active = TRUE",
    ].join(" "), [organizationId]),
  ]);

  response.json({
    products: products.rows.map(mapProduct),
    movements: movements.rows.map((row) => ({
      id: row.id,
      productId: row.product_id,
      productName: row.product_name,
      sku: row.sku,
      brandName: row.brand_name,
      movementType: row.movement_type,
      quantity: row.quantity,
      quantityBefore: row.quantity_before,
      quantityAfter: row.quantity_after,
      unitOfMeasure: row.unit_of_measure,
      reason: row.reason,
      actorName: row.actor_name || "Former team member",
      createdAt: row.created_at,
    })),
    summary: {
      activeProductCount: summary.rows[0].active_product_count,
      productsWithStock: summary.rows[0].products_with_stock,
      productsWithAvailableStock: summary.rows[0].products_with_available_stock,
    },
  });
});

router.post("/stock/:productId/adjustments", requirePermission("inventory.manage"), async (request, response) => {
  const parsed = stockAdjustmentSchema.safeParse(request.body);
  if (!parsed.success) return response.status(400).json({ error: validationError(parsed) });
  const organizationId = request.user.organization.id;
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const currentResult = await client.query([
      "SELECT i.on_hand_quantity, i.reserved_quantity, p.unit_of_measure, p.name, p.sku",
      "FROM manufacturer_inventory i",
      "JOIN manufacturer_products p ON p.id = i.product_id AND p.organization_id = i.organization_id",
      "WHERE i.organization_id = $1 AND i.product_id = $2 AND p.is_active = TRUE",
      "FOR UPDATE OF i",
    ].join(" "), [organizationId, request.params.productId]);
    const current = currentResult.rows[0];
    if (!current) {
      await client.query("ROLLBACK");
      return response.status(404).json({ error: "That active product was not found in your workspace." });
    }
    const before = current.on_hand_quantity;
    const reserved = current.reserved_quantity;
    const after = parsed.data.movementType === "INCREASE"
      ? before + parsed.data.quantity
      : before - parsed.data.quantity;
    if (after < 0) {
      await client.query("ROLLBACK");
      return response.status(409).json({ error: "Stock cannot be reduced below zero. Check the current quantity and try again." });
    }
    if (after < reserved) {
      await client.query("ROLLBACK");
      return response.status(409).json({ error: "That stock is reserved for an accepted purchase order. You can only remove unreserved stock." });
    }

    await client.query([
      "UPDATE manufacturer_inventory SET on_hand_quantity = $1, updated_at = NOW()",
      "WHERE organization_id = $2 AND product_id = $3",
    ].join(" "), [after, organizationId, request.params.productId]);
    const movementResult = await client.query([
      "INSERT INTO manufacturer_stock_movements",
      "(organization_id, product_id, actor_user_id, movement_type, quantity, quantity_before, quantity_after, unit_of_measure, reason)",
      "VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)",
      "RETURNING id, created_at",
    ].join(" "), [
      organizationId,
      request.params.productId,
      request.user.id,
      parsed.data.movementType,
      parsed.data.quantity,
      before,
      after,
      current.unit_of_measure,
      parsed.data.reason,
    ]);
    await client.query([
      "INSERT INTO audit_events (organization_id, actor_user_id, action, entity_type, entity_id, details)",
      "VALUES ($1, $2, 'MANUFACTURER_STOCK_ADJUSTED', 'manufacturer_product', $3, $4::jsonb)",
    ].join(" "), [organizationId, request.user.id, request.params.productId, JSON.stringify({ movementType: parsed.data.movementType, quantity: parsed.data.quantity, unitOfMeasure: current.unit_of_measure, quantityBefore: before, quantityAfter: after, reason: parsed.data.reason })]);
    await client.query("COMMIT");

    return response.status(201).json({
      movement: {
        id: movementResult.rows[0].id,
        productId: request.params.productId,
        productName: current.name,
        sku: current.sku,
        movementType: parsed.data.movementType,
        quantity: parsed.data.quantity,
        quantityBefore: before,
        quantityAfter: after,
        reservedQuantity: reserved,
        availableQuantity: after - reserved,
        unitOfMeasure: current.unit_of_measure,
        reason: parsed.data.reason,
        actorName: request.user.fullName,
        createdAt: movementResult.rows[0].created_at,
      },
    });
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
});

function mapProduct(row) {
  return {
    id: row.id,
    brandId: row.brand_id,
    brandName: row.brand_name,
    sku: row.sku,
    name: row.name,
    description: row.description,
    packSize: row.pack_size,
    unitOfMeasure: row.unit_of_measure,
    barcode: row.barcode,
    isActive: row.is_active,
    onHandQuantity: row.on_hand_quantity ?? 0,
    reservedQuantity: row.reserved_quantity ?? 0,
    availableQuantity: (row.on_hand_quantity ?? 0) - (row.reserved_quantity ?? 0),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export default router;
