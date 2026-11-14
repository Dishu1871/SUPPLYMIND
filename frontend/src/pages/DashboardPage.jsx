import { useCallback, useEffect, useState } from "react";
import {
  ArrowUpRight, Boxes, Building2, CalendarClock, ClipboardList, PackageCheck,
  RefreshCw, Store, Truck,
} from "lucide-react";
import { Link } from "react-router-dom";
import { api } from "../lib/api.js";
import { useWorkspaceRealtimeRefresh } from "../hooks/useWorkspaceRealtimeRefresh.js";

const dashboardCards = {
  MANUFACTURER: [
    { key: "activeProducts", label: "Active products", detail: "Available in your catalog", icon: Boxes, to: "/app/manufacturer/products", roles: ["OWNER", "MANAGER", "INVENTORY"] },
    { key: "availableUnits", label: "Available units", detail: "After current reservations", icon: PackageCheck, to: "/app/manufacturer/stock", roles: ["OWNER", "MANAGER", "INVENTORY"] },
    { key: "ordersToReview", label: "Orders to review", detail: "Requests from Wholesale", icon: ClipboardList, to: "/app/manufacturer/purchase-orders" },
    { key: "shipmentsInProgress", label: "Shipments in progress", detail: "Not fully received yet", icon: Truck, to: "/app/manufacturer/shipments", roles: ["OWNER", "MANAGER", "DISPATCH"] },
  ],
  WHOLESALE: [
    { key: "supplierOrders", label: "Supplier orders", detail: "Waiting for Manufacturer", icon: ClipboardList, to: "/app/wholesale/purchase-orders", roles: ["OWNER", "MANAGER", "PROCUREMENT"] },
    { key: "incomingShipments", label: "Incoming shipments", detail: "Not received yet", icon: Truck, to: "/app/wholesale/shipments" },
    { key: "availableUnits", label: "Available units", detail: "After retailer reservations", icon: Boxes, to: "/app/wholesale/inventory" },
    { key: "retailerOrdersToReview", label: "Retailer orders", detail: "Awaiting your review", icon: Store, to: "/app/wholesale/retailer-orders", roles: ["OWNER", "MANAGER", "WAREHOUSE", "SALES"] },
  ],
  RETAILER: [
    { key: "orders", label: "Orders", detail: "Sent to Wholesale", icon: ClipboardList, to: "/app/retailer/orders" },
    { key: "awaitingResponse", label: "Awaiting response", detail: "Wholesale review in progress", icon: CalendarClock, to: "/app/retailer/orders" },
    { key: "inDelivery", label: "In delivery", detail: "Dispatched or delivered", icon: Truck, to: "/app/retailer/orders" },
    { key: "connectedWholesalers", label: "Connected wholesalers", detail: "Active business connections", icon: Building2, to: "/app/retailer/catalog" },
  ],
};

const activityTitles = {
  PURCHASE_ORDER: "Purchase order",
  MANUFACTURER_SHIPMENT: "Shipment to Wholesale",
  SUPPLIER_ORDER: "Supplier purchase order",
  INCOMING_SHIPMENT: "Incoming shipment",
  RETAILER_ORDER: "Retailer order",
  RETAILER_SHIPMENT: "Retailer delivery",
  RETAILER_DELIVERY: "Delivery update",
};

const attentionTitles = {
  PURCHASE_ORDER: "Purchase order awaiting review",
  RETAILER_ORDER: "Retailer order awaiting review",
  INCOMING_SHIPMENT: "Shipment ready to receive",
  RETAILER_ORDER_WAITING: "Waiting for Wholesale response",
  RETAILER_RECEIPT: "Confirm delivery receipt",
};

const statusLabels = {
  SUBMITTED: "Submitted",
  ACCEPTED: "Accepted",
  PARTIALLY_ACCEPTED: "Partially accepted",
  REJECTED: "Rejected",
  PREPARING: "Preparing",
  DISPATCHED: "Dispatched",
  IN_TRANSIT: "In transit",
  DELIVERED: "Delivered",
  PARTIALLY_RECEIVED: "Partially received",
  RECEIVED: "Received",
};

function formatDate(value) {
  if (!value) return "Date unavailable";
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime())
    ? "Date unavailable"
    : new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(parsed);
}

function statusClass(status) {
  return "dashboard-status dashboard-status-" + String(status || "unknown").toLowerCase().replaceAll("_", "-");
}

export default function DashboardPage({ businessType, organization, jobRole }) {
  const [overview, setOverview] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const loadOverview = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const result = await api.workspaceOverview();
      setOverview(result.overview);
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadOverview();
  }, [businessType, loadOverview]);

  useWorkspaceRealtimeRefresh(loadOverview);

  const cards = (dashboardCards[businessType] || []).filter((card) =>
    (!card.roles || card.roles.includes(jobRole)) && overview?.metrics?.[card.key] !== undefined,
  );

  return (
    <div className="dashboard-page live-dashboard">
      <div className="dashboard-heading-row">
        <div>
          <div className="eyebrow">OPERATIONS OVERVIEW</div>
          <h1>Overview</h1>
          <p>Current activity for {organization.name}.</p>
        </div>
        <button className="button button-secondary dashboard-refresh" type="button" onClick={loadOverview} disabled={loading}>
          <RefreshCw size={15} className={loading ? "dashboard-refreshing" : ""} />
          {loading ? "Refreshing…" : "Refresh"}
        </button>
      </div>

      {error && <div className="form-alert manufacturer-alert dashboard-alert" role="alert">{error}</div>}

      {loading && !overview ? <section className="dashboard-metric-grid" aria-label="Loading overview">
        {Array.from({ length: 4 }, (_, index) => <div className="dashboard-metric-skeleton" key={index} />)}
      </section> : overview && <>
        <section className={"dashboard-metric-grid dashboard-metric-count-" + cards.length} aria-label="Business summary">
          {cards.map(({ key, label, detail, icon: Icon, to }) => (
            <Link className="dashboard-metric-card" to={to} key={key}>
              <div className="dashboard-metric-top">
                <span className="dashboard-metric-icon"><Icon size={19} /></span>
                <ArrowUpRight size={15} className="dashboard-metric-arrow" />
              </div>
              <div className="dashboard-metric-value">{Number(overview.metrics[key]).toLocaleString()}</div>
              <h2>{label}</h2>
              <p>{detail}</p>
            </Link>
          ))}
        </section>

        <section className="dashboard-insight-grid">
          <article className="dashboard-panel">
            <div className="dashboard-panel-heading">
              <div><h2>Needs attention</h2><p>Open items that may need a next step.</p></div>
              <span className="dashboard-count">{overview.attention.length}</span>
            </div>
            {overview.attention.length ? <div className="dashboard-feed-list">
              {overview.attention.map((item) => <Link className="dashboard-feed-row" to={item.href} key={item.id}>
                <span className="dashboard-feed-icon attention"><CalendarClock size={16} /></span>
                <span className="dashboard-feed-copy"><strong>{attentionTitles[item.kind] || "Needs attention"}</strong><small>{item.reference} · {item.counterpartName}</small></span>
                <span className={statusClass(item.status)}>{statusLabels[item.status] || item.status}</span>
                <ArrowUpRight size={15} className="dashboard-feed-arrow" />
              </Link>)}
            </div> : <div className="dashboard-feed-empty"><span className="dashboard-empty-mark"><PackageCheck size={18} /></span><strong>Nothing needs attention</strong><p>New requests and delivery actions will appear here.</p></div>}
          </article>

          <article className="dashboard-panel">
            <div className="dashboard-panel-heading">
              <div><h2>Recent activity</h2><p>Latest orders and shipment updates.</p></div>
              <span className="dashboard-count">{overview.activity.length}</span>
            </div>
            {overview.activity.length ? <div className="dashboard-feed-list">
              {overview.activity.map((item) => <Link className="dashboard-feed-row" to={item.href} key={item.id}>
                <span className="dashboard-feed-icon">{item.kind.includes("SHIPMENT") || item.kind.includes("DELIVERY") ? <Truck size={16} /> : <ClipboardList size={16} />}</span>
                <span className="dashboard-feed-copy"><strong>{activityTitles[item.kind] || "Business update"}</strong><small>{item.reference} · {item.counterpartName} · {formatDate(item.updatedAt)}</small></span>
                <span className={statusClass(item.status)}>{statusLabels[item.status] || item.status}</span>
                <ArrowUpRight size={15} className="dashboard-feed-arrow" />
              </Link>)}
            </div> : <div className="dashboard-feed-empty"><span className="dashboard-empty-mark"><ClipboardList size={18} /></span><strong>No activity yet</strong><p>Orders and shipment updates will appear here.</p></div>}
          </article>
        </section>
      </>}
    </div>
  );
}
