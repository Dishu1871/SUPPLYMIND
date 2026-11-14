import { useEffect, useState } from "react";
import { ArrowDown, ArrowUp, CalendarClock, Check, ClipboardList, PackageCheck, PackageSearch, Truck } from "lucide-react";
import { Link, useLocation } from "react-router-dom";
import { useAuth } from "../auth/AuthProvider.jsx";
import { api } from "../lib/api.js";
import { formatDateOnly } from "../lib/dates.js";
import { useWorkspaceRealtimeRefresh } from "../hooks/useWorkspaceRealtimeRefresh.js";

const labels = {
  SUBMITTED: "Submitted", ACCEPTED: "Accepted", PARTIALLY_ACCEPTED: "Partially accepted", REJECTED: "Rejected",
  PREPARING: "Preparing", DISPATCHED: "Dispatched", IN_TRANSIT: "In transit", DELIVERED: "Delivered", RECEIVED: "Received",
};
function label(value) { return labels[value] || value; }
function date(value) { const parsed = new Date(value); return Number.isNaN(parsed.getTime()) ? "Date unavailable" : new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(parsed); }

export default function RetailerOrdersPage() {
  const { user } = useAuth();
  const location = useLocation();
  const canConfirm = ["OWNER", "BUYER"].includes(user.jobRole);
  const [orders, setOrders] = useState([]);
  const [loading, setLoading] = useState(true);
  const [selectedId, setSelectedId] = useState("");
  const [selectedOrder, setSelectedOrder] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState(location.state?.notice || "");

  async function loadOrders() {
    const result = await api.retailerOrders();
    setOrders(result.orders);
  }

  useEffect(() => {
    let active = true;
    api.retailerOrders().then((result) => { if (active) setOrders(result.orders); })
      .catch((requestError) => { if (active) setError(requestError.message); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);

  async function loadOrderDetails(orderId) {
    setSelectedOrder(null);
    setDetailError("");
    setDetailLoading(true);
    try {
      const result = await api.retailerOrder(orderId);
      setSelectedOrder(result.order);
    } catch (requestError) { setDetailError(requestError.message); }
    finally { setDetailLoading(false); }
  }

  useWorkspaceRealtimeRefresh(async () => {
    try {
      await loadOrders();
      if (selectedId) await loadOrderDetails(selectedId);
    } catch (requestError) {
      setError(requestError.message);
    }
  });

  async function openOrder(orderId) {
    if (selectedId === orderId) {
      setSelectedId("");
      setSelectedOrder(null);
      setDetailError("");
      return;
    }
    setSelectedId(orderId);
    await loadOrderDetails(orderId);
  }

  async function confirmReceipt() {
    if (!selectedOrder?.shipment) return;
    setConfirming(true);
    setError("");
    try {
      await api.confirmRetailerShipmentReceipt(selectedOrder.shipment.id);
      setNotice("Receipt confirmed for shipment " + selectedOrder.shipment.shipmentNumber + ".");
      const [orderResult] = await Promise.all([api.retailerOrder(selectedOrder.id), loadOrders()]);
      setSelectedOrder(orderResult.order);
    } catch (requestError) { setError(requestError.message); }
    finally { setConfirming(false); }
  }

  return (
    <div className="manufacturer-page retailer-orders-page">
      <div className="dashboard-heading-row"><div><div className="eyebrow">ORDER HISTORY</div><h1>My orders</h1><p>Review Wholesale responses, accepted quantities, and delivery progress.</p></div><Link className="button button-primary" to="/app/retailer/catalog"><PackageSearch size={15} /> Browse products</Link></div>
      {notice && <div className="team-notice" role="status">{notice}</div>}
      {error && <div className="form-alert manufacturer-alert" role="alert">{error}</div>}
      <section className="manufacturer-stat-grid manufacturer-stat-grid-3">
        <article className="manufacturer-stat-card"><span className="manufacturer-stat-icon"><ClipboardList size={18} /></span><div><small>ORDERS</small><strong>{loading ? "—" : orders.length}</strong></div></article>
        <article className="manufacturer-stat-card"><span className="manufacturer-stat-icon"><CalendarClock size={18} /></span><div><small>AWAITING REVIEW</small><strong>{loading ? "—" : orders.filter((order) => order.status === "SUBMITTED").length}</strong></div></article>
        <article className="manufacturer-stat-card"><span className="manufacturer-stat-icon"><Truck size={18} /></span><div><small>IN DELIVERY</small><strong>{loading ? "—" : orders.filter((order) => ["DISPATCHED", "IN_TRANSIT", "DELIVERED"].includes(order.status)).length}</strong></div></article>
      </section>
      <section className="retailer-order-list">
        {loading ? <div className="manufacturer-panel"><div className="manufacturer-empty">Loading retailer orders…</div></div> : orders.length === 0 ? <div className="manufacturer-panel"><div className="manufacturer-empty-state"><span className="empty-state-icon"><ClipboardList size={22} /></span><h3>No orders yet</h3><p>Browse a connected wholesaler’s catalog to place your first order.</p><Link className="button button-primary" to="/app/retailer/catalog"><PackageSearch size={15} /> Browse products</Link></div></div> : orders.map((order) => {
          const expanded = selectedId === order.id;
          const detail = expanded ? selectedOrder : null;
          return <article className={"shipment-card retailer-order-card" + (expanded ? " expanded" : "")} key={order.id}>
            <button className="shipment-summary retailer-order-summary" type="button" onClick={() => openOrder(order.id)} aria-expanded={expanded}>
              <span className="purchase-order-icon"><ClipboardList size={18} /></span>
              <span className="shipment-main"><strong>{order.orderNumber}</strong><small>{order.counterpartName} · {date(order.createdAt)}</small></span>
              <span className="shipment-quantity"><strong>{order.lineCount} {order.lineCount === 1 ? "product" : "products"}</strong><small>{order.acceptedQuantity} accepted · {order.dispatchedQuantity} dispatched</small></span>
              <span className={"purchase-order-status retailer-status retailer-status-" + order.status.toLowerCase().replaceAll("_", "-")}>{label(order.status)}</span>
              <span className="purchase-order-expand">{expanded ? <ArrowUp size={16} /> : <ArrowDown size={16} />}</span>
            </button>
            {expanded && <div className="shipment-detail">
              {detailLoading ? <div className="manufacturer-empty">Loading order details…</div> : detailError ? <div className="retailer-order-detail-error" role="alert"><p>{detailError}</p><button className="button button-secondary" type="button" onClick={() => loadOrderDetails(order.id)}>Try again</button></div> : detail ? <>
                <div className="shipment-detail-heading"><div><h2>{detail.orderNumber}</h2><p>Wholesale business · {detail.counterpartName}</p></div><span className={"purchase-order-status retailer-status retailer-status-" + detail.status.toLowerCase().replaceAll("_", "-")}>{label(detail.status)}</span></div>
                <div className="shipment-meta-grid retailer-order-meta"><div><small>DELIVERY ADDRESS</small><strong>{[detail.recipientName, detail.deliveryAddressLine1, detail.deliveryAddressLine2, detail.deliveryCity, detail.deliveryState, detail.deliveryPostalCode].filter(Boolean).join(", ")}</strong></div><div><small>CONTACT</small><strong>{detail.deliveryPhone || "Not provided"}</strong></div><div><small>WAREHOUSE</small><strong>{detail.warehouseName || "Not assigned yet"}</strong></div><div><small>ORDERED</small><strong>{date(detail.createdAt)}</strong></div></div>
                {detail.note && <div className="purchase-order-note"><strong>Your note</strong><p>{detail.note}</p></div>}
                {detail.responseNote && <div className="purchase-order-note"><strong>Wholesale response</strong><p>{detail.responseNote}</p></div>}
                <div className="manufacturer-table-wrap"><table className="manufacturer-table"><thead><tr><th>PRODUCT</th><th>SKU</th><th>REQUESTED</th><th>ACCEPTED</th><th>DISPATCHED</th></tr></thead><tbody>{detail.lines.map((line) => <tr key={line.id}><td><div className="movement-product"><strong>{line.productName}</strong><small>{line.packSize || "Pack size not set"}</small></div></td><td className="catalog-mono">{line.sku}</td><td>{line.requestedQuantity.toLocaleString()} {line.unitOfMeasure}</td><td>{line.acceptedQuantity.toLocaleString()} {line.unitOfMeasure}</td><td>{line.dispatchedQuantity.toLocaleString()} {line.unitOfMeasure}</td></tr>)}</tbody></table></div>
                <div className="shipment-timeline"><h3>Order history</h3>{detail.events.map((event) => <article className="shipment-event" key={event.id}><span className="shipment-event-marker" /><div><strong>{label(event.status)}</strong><small>{date(event.createdAt)} · {event.actorName}</small>{event.note && <p>{event.note}</p>}</div></article>)}</div>
                {detail.shipment && <section className="retailer-delivery-card"><div className="shipment-detail-heading"><div><h3><PackageCheck size={15} /> Shipment {detail.shipment.shipmentNumber}</h3><p>{detail.shipment.transporterName} · {detail.shipment.trackingReference || "No tracking reference"}</p></div><span className={"purchase-order-status shipment-status shipment-status-" + detail.shipment.status.toLowerCase().replaceAll("_", "-")}>{label(detail.shipment.status)}</span></div>
                  <div className="shipment-meta-grid"><div><small>ESTIMATED DELIVERY</small><strong>{formatDateOnly(detail.shipment.estimatedDeliveryDate)}</strong></div><div><small>SHIPPED FROM</small><strong>{detail.shipment.warehouseName}</strong></div></div>
                  <div className="shipment-timeline"><h3>Delivery tracking</h3>{detail.shipment.events.map((event) => <article className="shipment-event" key={event.id}><span className="shipment-event-marker" /><div><strong>{label(event.status)}</strong><small>{date(event.createdAt)} · {event.actorName}{event.location ? " · " + event.location : ""}</small>{event.note && <p>{event.note}</p>}</div></article>)}</div>
                  {canConfirm && detail.shipment.status === "DELIVERED" && <button className="button button-primary retailer-receipt-button" type="button" onClick={confirmReceipt} disabled={confirming}><Check size={15} />{confirming ? "Confirming…" : "Confirm receipt"}</button>}
                </section>}
              </> : null}
            </div>}
          </article>;
        })}
      </section>
    </div>
  );
}
