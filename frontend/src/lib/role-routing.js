export const BUSINESS_TYPES = {
  MANUFACTURER: "MANUFACTURER",
  WHOLESALE: "WHOLESALE",
  RETAILER: "RETAILER",
};

export const BUSINESS_TYPE_DETAILS = {
  MANUFACTURER: {
    label: "Manufacturer",
    route: "/app/manufacturer",
    description: "Manage products, available stock, and wholesale purchase orders.",
  },
  WHOLESALE: {
    label: "Wholesale",
    route: "/app/wholesale",
    description: "Manage suppliers, warehouses, inventory, and retailer orders.",
  },
  RETAILER: {
    label: "Retailer",
    route: "/app/retailer",
    description: "Browse products, place orders, and follow deliveries.",
  },
};

export function routeForBusinessType(businessType) {
  return BUSINESS_TYPE_DETAILS[businessType]?.route || "/login";
}
