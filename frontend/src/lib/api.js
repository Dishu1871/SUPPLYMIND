const API_BASE = import.meta.env.VITE_API_URL || "http://localhost:4000/api/v1";
export const WORKSPACE_DATA_CHANGED_EVENT = "supplymind:workspace-data-changed";
export const WORKSPACE_REMOTE_DATA_CHANGED_EVENT = "supplymind:workspace-remote-data-changed";

export function createWorkspaceEventSource() {
  return new EventSource(API_BASE + "/events", { withCredentials: true });
}

function notifyWorkspaceDataChanged(path, options) {
  const method = (options.method || "GET").toUpperCase();
  if (method !== "GET" && !path.startsWith("/auth/") && typeof window !== "undefined") {
    window.dispatchEvent(new Event(WORKSPACE_DATA_CHANGED_EVENT));
  }
}

async function request(path, options = {}) {
  let response;
  try {
    response = await fetch(API_BASE + path, {
      ...options,
      credentials: "include",
      headers: {
        "Content-Type": "application/json",
        ...options.headers,
      },
    });
  } catch {
    throw new Error("SUPPLYMIND could not reach the server. Start the backend and check its database connection.");
  }

  if (response.status === 204) {
    notifyWorkspaceDataChanged(path, options);
    return null;
  }

  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(payload.error || "The request could not be completed.");
    error.status = response.status;
    throw error;
  }
  notifyWorkspaceDataChanged(path, options);
  return payload;
}

export const api = {
  register: (data) =>
    request("/auth/register", { method: "POST", body: JSON.stringify(data) }),
  login: (data) =>
    request("/auth/login", { method: "POST", body: JSON.stringify(data) }),
  me: () => request("/auth/me"),
  logout: () => request("/auth/logout", { method: "POST" }),
  workspaceSetup: () => request("/workspace/setup"),
  workspaceOverview: () => request("/workspace/overview"),
  aiStatus: () => request("/ai/status"),
  askAssistant: (data) => request("/ai/assistant", { method: "POST", body: JSON.stringify(data) }),
  team: () => request("/team"),
  manufacturerBrands: () => request("/manufacturer/brands"),
  createManufacturerBrand: (data) =>
    request("/manufacturer/brands", { method: "POST", body: JSON.stringify(data) }),
  updateManufacturerBrand: (id, data) =>
    request("/manufacturer/brands/" + encodeURIComponent(id), { method: "PATCH", body: JSON.stringify(data) }),
  manufacturerProducts: ({ search = "", includeArchived = false } = {}) => {
    const query = new URLSearchParams({ search, includeArchived: String(includeArchived) });
    return request("/manufacturer/products?" + query.toString());
  },
  createManufacturerProduct: (data) =>
    request("/manufacturer/products", { method: "POST", body: JSON.stringify(data) }),
  updateManufacturerProduct: (id, data) =>
    request("/manufacturer/products/" + encodeURIComponent(id), { method: "PATCH", body: JSON.stringify(data) }),
  setManufacturerProductStatus: (id, isActive) =>
    request("/manufacturer/products/" + encodeURIComponent(id) + "/status", { method: "PATCH", body: JSON.stringify({ isActive }) }),
  manufacturerStock: () => request("/manufacturer/stock"),
  adjustManufacturerStock: (productId, data) =>
    request("/manufacturer/stock/" + encodeURIComponent(productId) + "/adjustments", { method: "POST", body: JSON.stringify(data) }),
  manufacturerPartners: () => request("/manufacturer/partners"),
  manufacturerPartnerInvitations: () => request("/manufacturer/partner-invitations"),
  createManufacturerPartnerInvitation: () => request("/manufacturer/partner-invitations", { method: "POST", body: "{}" }),
  revokeManufacturerPartnerInvitation: (id) =>
    request("/manufacturer/partner-invitations/" + encodeURIComponent(id), { method: "DELETE" }),
  getSupplierConnectionInvitation: (token) => request("/supplier-invitations/" + encodeURIComponent(token)),
  acceptSupplierConnectionInvitation: (token) =>
    request("/supplier-invitations/" + encodeURIComponent(token) + "/accept", { method: "POST", body: "{}" }),
  wholesaleSuppliers: () => request("/wholesale/suppliers"),
  wholesaleSupplierCatalog: (manufacturerOrganizationId) =>
    request("/wholesale/suppliers/" + encodeURIComponent(manufacturerOrganizationId) + "/catalog"),
  createWholesalePurchaseOrder: (data) =>
    request("/wholesale/purchase-orders", { method: "POST", body: JSON.stringify(data) }),
  wholesalePurchaseOrders: () => request("/wholesale/purchase-orders"),
  wholesalePurchaseOrder: (id) => request("/wholesale/purchase-orders/" + encodeURIComponent(id)),
  manufacturerPurchaseOrders: () => request("/manufacturer/purchase-orders"),
  manufacturerPurchaseOrder: (id) => request("/manufacturer/purchase-orders/" + encodeURIComponent(id)),
  respondToManufacturerPurchaseOrder: (id, data) =>
    request("/manufacturer/purchase-orders/" + encodeURIComponent(id) + "/response", { method: "PATCH", body: JSON.stringify(data) }),
  manufacturerShipments: () => request("/manufacturer/shipments"),
  manufacturerShipment: (id) => request("/manufacturer/shipments/" + encodeURIComponent(id)),
  createManufacturerShipment: (purchaseOrderId, data) =>
    request("/manufacturer/purchase-orders/" + encodeURIComponent(purchaseOrderId) + "/shipments", { method: "POST", body: JSON.stringify(data) }),
  dispatchManufacturerShipment: (id) =>
    request("/manufacturer/shipments/" + encodeURIComponent(id) + "/dispatch", { method: "POST", body: "{}" }),
  updateManufacturerShipmentStatus: (id, data) =>
    request("/manufacturer/shipments/" + encodeURIComponent(id) + "/status", { method: "PATCH", body: JSON.stringify(data) }),
  wholesaleShipments: () => request("/wholesale/shipments"),
  wholesaleShipment: (id) => request("/wholesale/shipments/" + encodeURIComponent(id)),
  recordWholesaleShipmentReceipt: (id, data) =>
    request("/wholesale/shipments/" + encodeURIComponent(id) + "/receipt", { method: "POST", body: JSON.stringify(data) }),
  wholesaleInventory: () => request("/wholesale/inventory"),
  wholesaleInventoryMovements: () => request("/wholesale/inventory/movements"),
  wholesaleWarehouses: () => request("/wholesale/warehouses"),
  createWholesaleWarehouse: (data) =>
    request("/wholesale/warehouses", { method: "POST", body: JSON.stringify(data) }),
  updateWholesaleWarehouse: (id, data) =>
    request("/wholesale/warehouses/" + encodeURIComponent(id), { method: "PATCH", body: JSON.stringify(data) }),
  transferWholesaleInventory: (data) =>
    request("/wholesale/inventory/transfers", { method: "POST", body: JSON.stringify(data) }),
  createWholesaleRetailerInvitation: () =>
    request("/wholesale/retailer-invitations", { method: "POST", body: "{}" }),
  wholesaleRetailerInvitations: () => request("/wholesale/retailer-invitations"),
  revokeWholesaleRetailerInvitation: (id) =>
    request("/wholesale/retailer-invitations/" + encodeURIComponent(id), { method: "DELETE" }),
  wholesaleRetailers: () => request("/wholesale/retailers"),
  getRetailerConnectionInvitation: (token) => request("/retailer-invitations/" + encodeURIComponent(token)),
  acceptRetailerConnectionInvitation: (token) =>
    request("/retailer-invitations/" + encodeURIComponent(token) + "/accept", { method: "POST", body: "{}" }),
  retailerWholesalers: () => request("/retailer/wholesalers"),
  retailerWholesaleCatalog: (wholesaleOrganizationId) =>
    request("/retailer/wholesalers/" + encodeURIComponent(wholesaleOrganizationId) + "/catalog"),
  createRetailerOrder: (data) =>
    request("/retailer/orders", { method: "POST", body: JSON.stringify(data) }),
  retailerOrders: () => request("/retailer/orders"),
  retailerOrder: (id) => request("/retailer/orders/" + encodeURIComponent(id)),
  confirmRetailerShipmentReceipt: (shipmentId, data = {}) =>
    request("/retailer/shipments/" + encodeURIComponent(shipmentId) + "/receipt", { method: "POST", body: JSON.stringify(data) }),
  wholesaleRetailerOrders: () => request("/wholesale/retailer-orders"),
  wholesaleRetailerOrder: (id) => request("/wholesale/retailer-orders/" + encodeURIComponent(id)),
  respondToRetailerOrder: (id, data) =>
    request("/wholesale/retailer-orders/" + encodeURIComponent(id) + "/response", { method: "PATCH", body: JSON.stringify(data) }),
  createRetailerOrderShipment: (orderId, data) =>
    request("/wholesale/retailer-orders/" + encodeURIComponent(orderId) + "/shipment", { method: "POST", body: JSON.stringify(data) }),
  dispatchRetailerShipment: (id) =>
    request("/wholesale/retailer-shipments/" + encodeURIComponent(id) + "/dispatch", { method: "POST", body: "{}" }),
  updateRetailerShipmentStatus: (id, data) =>
    request("/wholesale/retailer-shipments/" + encodeURIComponent(id) + "/status", { method: "PATCH", body: JSON.stringify(data) }),
  createTeamInvitation: (data) =>
    request("/team/invitations", { method: "POST", body: JSON.stringify(data) }),
  revokeTeamInvitation: (id) =>
    request("/team/invitations/" + encodeURIComponent(id), { method: "DELETE" }),
  updateTeamMemberRole: (id, jobRole) =>
    request("/team/members/" + encodeURIComponent(id) + "/role", { method: "PATCH", body: JSON.stringify({ jobRole }) }),
  getInvitation: (token) => request("/invitations/" + encodeURIComponent(token)),
  acceptInvitation: (token, data) =>
    request("/invitations/" + encodeURIComponent(token) + "/accept", { method: "POST", body: JSON.stringify(data) }),
};
