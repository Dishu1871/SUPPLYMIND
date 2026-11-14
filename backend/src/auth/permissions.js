const rolePermissions = {
  MANUFACTURER: {
    OWNER: ["team.read", "team.manage", "catalog.read", "catalog.manage", "inventory.manage", "partners.read", "partners.manage", "purchase_orders.read", "purchase_orders.manage", "shipments.read", "shipments.manage"],
    MANAGER: ["team.read", "catalog.read", "catalog.manage", "inventory.manage", "partners.read", "partners.manage", "purchase_orders.read", "purchase_orders.manage", "shipments.read", "shipments.manage"],
    INVENTORY: ["team.read", "catalog.read", "inventory.manage", "purchase_orders.read"],
    DISPATCH: ["team.read", "purchase_orders.read", "shipments.read", "shipments.manage"],
  },
  WHOLESALE: {
    OWNER: ["team.read", "team.manage", "suppliers.read", "suppliers.manage", "purchase_orders.read", "purchase_orders.manage", "purchase_orders.receive", "warehouses.read", "warehouses.manage", "inventory.read", "inventory.manage", "retailer_orders.read", "retailer_orders.manage", "retailer_orders.fulfill", "shipments.read", "shipments.manage"],
    MANAGER: ["team.read", "suppliers.read", "suppliers.manage", "purchase_orders.read", "purchase_orders.manage", "purchase_orders.receive", "warehouses.read", "warehouses.manage", "inventory.read", "inventory.manage", "retailer_orders.read", "retailer_orders.manage", "retailer_orders.fulfill", "shipments.read", "shipments.manage"],
    PROCUREMENT: ["team.read", "suppliers.read", "purchase_orders.read", "purchase_orders.manage", "warehouses.read", "inventory.read", "shipments.read"],
    WAREHOUSE: ["team.read", "warehouses.read", "warehouses.manage", "inventory.read", "inventory.manage", "purchase_orders.receive", "retailer_orders.read", "retailer_orders.fulfill", "shipments.read"],
    SALES: ["team.read", "retailer_orders.read", "retailer_orders.manage", "retailer_orders.fulfill", "warehouses.read", "inventory.read", "shipments.read", "shipments.manage"],
  },
  RETAILER: {
    OWNER: ["team.read", "team.manage", "profile.manage", "catalog.read", "orders.read", "orders.manage", "shipments.read"],
    BUYER: ["team.read", "profile.manage", "catalog.read", "orders.read", "orders.manage", "shipments.read"],
    STAFF: ["team.read", "catalog.read", "orders.read", "shipments.read"],
  },
};

export const roleOptionsByBusinessType = {
  MANUFACTURER: [
    { value: "MANAGER", label: "Operations manager", description: "Manage products, stock, purchase orders, and shipments." },
    { value: "INVENTORY", label: "Inventory staff", description: "Maintain product and stock records." },
    { value: "DISPATCH", label: "Dispatch staff", description: "Prepare and update outbound shipments." },
  ],
  WHOLESALE: [
    { value: "MANAGER", label: "Operations manager", description: "Manage purchasing, warehouses, retailer orders, and shipments." },
    { value: "PROCUREMENT", label: "Procurement staff", description: "Manage supplier records and manufacturer orders." },
    { value: "WAREHOUSE", label: "Warehouse staff", description: "Manage warehouse inventory and goods receipt." },
    { value: "SALES", label: "Retail order staff", description: "Handle retailer orders and outgoing shipments." },
  ],
  RETAILER: [
    { value: "BUYER", label: "Buyer", description: "Manage product selection and retailer orders." },
    { value: "STAFF", label: "Retail staff", description: "View products, orders, and shipment progress." },
  ],
};

export function hasPermission(user, permission) {
  return Boolean(rolePermissions[user?.businessType]?.[user?.jobRole]?.includes(permission));
}

export function requirePermission(permission) {
  return (request, response, next) => {
    if (!hasPermission(request.user, permission)) {
      return response.status(403).json({ error: "Your workspace role does not allow this action." });
    }
    return next();
  };
}
