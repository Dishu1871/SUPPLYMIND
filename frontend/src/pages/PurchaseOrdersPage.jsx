import { useEffect, useState } from "react";
import { AlertCircle, ArrowDown, ArrowUp, Check, ClipboardList, PackageSearch, X } from "lucide-react";
import { useLocation, useNavigate } from "react-router-dom";
import { useAuth } from "../auth/AuthProvider.jsx";
import { api } from "../lib/api.js";
import { useWorkspaceRealtimeRefresh } from "../hooks/useWorkspaceRealtimeRefresh.js";

function formatDate(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Date unavailable";
  return new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(date);
}

function statusLabel(status) {
  return ({
    SUBMITTED: "Submitted",
    ACCEPTED: "Accepted",
    PARTIALLY_ACCEPTED: "Partially accepted",
    REJECTED: "Rejected",
  })[status] || status;
}

export default function PurchaseOrdersPage() {
  const { user } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const isManufacturer = user.businessType === "MANUFACTURER";
  const canRespond = isManufacturer && ["OWNER", "MANAGER"].includes(user.jobRole);
  const canPrepareShipment = isManufacturer && ["OWNER", "MANAGER", "DISPATCH"].includes(user.jobRole);
  const [orders, setOrders] = useState([]);
  const [loading, setLoading] = useState(true);
  const [selectedId, setSelectedId] = useState("");
  const [selectedOrder, setSelectedOrder] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [responseOpen, setResponseOpen] = useState(false);
  const [responseQuantities, setResponseQuantities] = useState({});
  const [responseNote, setResponseNote] = useState("");
  const [responding, setResponding] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState(location.state?.notice || "");

  useEffect(() => {
    let active = true;
    const load = isManufacturer ? api.manufacturerPurchaseOrders() : api.wholesalePurchaseOrders();
    load.then((result) => { if (active) setOrders(result.orders); })
      .catch((requestError) => { if (active) setError(requestError.message); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [isManufacturer]);

  async function loadOrderDetails(orderId) {
    const result = isManufacturer
      ? await api.manufacturerPurchaseOrder(orderId)
      : await api.wholesalePurchaseOrder(orderId);
    return result.order;
  }

  useWorkspaceRealtimeRefresh(async () => {
    try {
      const result = isManufacturer ? await api.manufacturerPurchaseOrders() : await api.wholesalePurchaseOrders();
      setOrders(result.orders);
      if (selectedId) setSelectedOrder(await loadOrderDetails(selectedId));
    } catch (requestError) {
      setError(requestError.message);
    }
  });

  async function toggleOrder(orderId) {
    if (selectedId === orderId) {
      setSelectedId("");
      setSelectedOrder(null);
      return;
    }
    setSelectedId(orderId);
    setSelectedOrder(null);
    setError("");
    setDetailLoading(true);
    try {
      setSelectedOrder(await loadOrderDetails(orderId));
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setDetailLoading(false);
    }
  }

  function openResponse() {
    if (!selectedOrder) return;
    setResponseQuantities(Object.fromEntries(selectedOrder.lines.map((line) => [
      line.id,
      String(Math.min(line.requestedQuantity, line.currentAvailableQuantity)),
    ])));
    setResponseNote("");
    setError("");
    setResponseOpen(true);
  }

  async function submitResponse(event) {
    event.preventDefault();
    if (!selectedOrder) return;
    setResponding(true);
    setError("");
    setNotice("");
    try {
      const result = await api.respondToManufacturerPurchaseOrder(selectedOrder.id, {
        responseNote,
        lines: selectedOrder.lines.map((line) => ({
          lineId: line.id,
          acceptedQuantity: Number(responseQuantities[line.id]),
        })),
      });
      const [listResult, updatedOrder] = await Promise.all([
        api.manufacturerPurchaseOrders(),
        loadOrderDetails(selectedOrder.id),
      ]);
      setOrders(listResult.orders);
      setSelectedOrder(updatedOrder);
      setResponseOpen(false);
      setNotice(result.order.poNumber + " is now " + statusLabel(result.order.status).toLowerCase() + ". Accepted quantities have been reserved.");
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setResponding(false);
    }
  }

  const responseNeedsNote = Boolean(selectedOrder?.lines.some((line) => Number(responseQuantities[line.id]) < line.requestedQuantity));

  return (
    <div className="purchase-orders-page">
      <div className="dashboard-heading-row">
        <div>
          <div className="eyebrow">ORDER MANAGEMENT</div>
          <h1>{isManufacturer ? "Incoming purchase orders" : "Purchase orders"}</h1>
          <p>{isManufacturer ? "Review and respond to purchase requests from connected Wholesale partners." : "Track purchase requests sent to your connected Manufacturer suppliers."}</p>
        </div>
        {!isManufacturer && <button className="button button-primary" type="button" onClick={() => navigate("/app/wholesale/suppliers")}><PackageSearch size={15} /> Browse suppliers</button>}
      </div>

      {notice && <div className="team-notice" role="status">{notice}</div>}
      {error && !responseOpen && <div className="form-alert manufacturer-alert" role="alert">{error}</div>}
      {isManufacturer
        ? <div className="order-stage-note"><ClipboardList size={16} /><span>Accepted quantities are reserved against available stock. Reserved stock remains on hand until it is dispatched.</span></div>
        : <div className="order-stage-note"><ClipboardList size={16} /><span>Submitting an order does not reserve stock. The Manufacturer’s accepted quantities will be reserved and shown here after review.</span></div>}

      <section className="purchase-order-list">
        {loading ? <div className="manufacturer-panel"><div className="manufacturer-empty">Loading purchase orders…</div></div> : orders.length === 0 ? (
          <div className="manufacturer-panel"><div className="manufacturer-empty-state"><span className="empty-state-icon"><ClipboardList size={22} /></span><h3>{isManufacturer ? "No incoming orders yet" : "No purchase orders yet"}</h3><p>{isManufacturer ? "When a connected Wholesale business submits a request, it will appear here." : "Browse a connected supplier’s catalog to prepare your first purchase request."}</p>{!isManufacturer && <button className="button button-primary" type="button" onClick={() => navigate("/app/wholesale/suppliers")}><PackageSearch size={15} /> Browse suppliers</button>}</div></div>
        ) : orders.map((order) => {
          const counterpartName = isManufacturer ? order.wholesaleName : order.manufacturerName;
          const expanded = selectedId === order.id;
          return <article className={"purchase-order-card" + (expanded ? " expanded" : "")} key={order.id}>
            <button className="purchase-order-summary" type="button" onClick={() => toggleOrder(order.id)} aria-expanded={expanded}>
              <span className="purchase-order-icon"><ClipboardList size={18} /></span>
              <span className="purchase-order-main"><strong>{order.poNumber}</strong><small>{counterpartName}</small></span>
              <span className="purchase-order-date">{formatDate(order.createdAt)}</span>
              <span className="purchase-order-items">{order.lineCount} {order.lineCount === 1 ? "product" : "products"}</span>
              <span className={"purchase-order-status purchase-status-" + order.status.toLowerCase().replaceAll("_", "-")}>{statusLabel(order.status)}</span>
              <span className="purchase-order-expand">{expanded ? <ArrowUp size={16} /> : <ArrowDown size={16} />}</span>
            </button>
            {expanded && <div className="purchase-order-detail">
              {detailLoading ? <div className="manufacturer-empty">Loading order details…</div> : selectedOrder ? <>
                <div className="purchase-order-detail-heading"><div><h2>Requested products</h2><p>Submitted {formatDate(selectedOrder.createdAt)} by {counterpartName}.</p></div><span className={"purchase-order-status purchase-status-" + selectedOrder.status.toLowerCase().replaceAll("_", "-")}>{statusLabel(selectedOrder.status)}</span></div>
                <div className="manufacturer-table-wrap"><table className="manufacturer-table"><thead><tr><th>PRODUCT</th><th>SKU</th><th>PACK SIZE</th><th>REQUESTED</th><th>AVAILABLE AT SUBMISSION</th>{isManufacturer && selectedOrder.status === "SUBMITTED" && <th>CURRENT AVAILABLE</th>}{selectedOrder.status !== "SUBMITTED" && <><th>ACCEPTED</th><th>PREPARED</th><th>DISPATCHED</th></>}</tr></thead><tbody>{selectedOrder.lines.map((line) => <tr key={line.id}><td><div className="movement-product"><strong>{line.productName}</strong></div></td><td className="catalog-mono">{line.sku}</td><td>{line.packSize || "—"}</td><td><strong>{line.requestedQuantity.toLocaleString()} {line.unitOfMeasure}</strong></td><td>{line.availabilityAtSubmission.toLocaleString()} {line.unitOfMeasure}</td>{isManufacturer && selectedOrder.status === "SUBMITTED" && <td>{line.currentAvailableQuantity.toLocaleString()} {line.unitOfMeasure}</td>}{selectedOrder.status !== "SUBMITTED" && <><td><strong>{Number(line.acceptedQuantity || 0).toLocaleString()} {line.unitOfMeasure}</strong></td><td>{Number(line.preparingShipmentQuantity || 0).toLocaleString()} {line.unitOfMeasure}</td><td>{Number(line.dispatchedQuantity || 0).toLocaleString()} {line.unitOfMeasure}</td></>}</tr>)}</tbody></table></div>
                {selectedOrder.note && <div className="purchase-order-note"><strong>Wholesale note</strong><p>{selectedOrder.note}</p></div>}
                {selectedOrder.manufacturerResponseNote && <div className="purchase-order-note manufacturer-response-note"><strong>Manufacturer response</strong><p>{selectedOrder.manufacturerResponseNote}</p></div>}
                {canRespond && selectedOrder.status === "SUBMITTED" && <div className="purchase-order-action-row"><p>Enter the quantity accepted for each product. Those quantities will be reserved from current available stock.</p><button className="button button-primary" type="button" onClick={openResponse}><Check size={15} /> Review and respond</button></div>}
                {canPrepareShipment && ["ACCEPTED", "PARTIALLY_ACCEPTED"].includes(selectedOrder.status) && <div className="purchase-order-action-row"><p>Prepare an outbound shipment for quantities accepted by the manufacturer.</p><button className="button button-primary" type="button" onClick={() => navigate("/app/manufacturer/shipments")}><PackageSearch size={15} /> Prepare shipment</button></div>}
              </> : null}
            </div>}
          </article>;
        })}
      </section>

      {responseOpen && selectedOrder && <div className="dialog-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget && !responding) setResponseOpen(false); }}>
        <section className="manufacturer-dialog order-response-dialog" role="dialog" aria-modal="true" aria-labelledby="order-response-title">
          <div className="dialog-heading"><div><span className="eyebrow">MANUFACTURER REVIEW</span><h2 id="order-response-title">Respond to {selectedOrder.poNumber}</h2></div><button className="dialog-close" type="button" onClick={() => !responding && setResponseOpen(false)} aria-label="Close"><X size={18} /></button></div>
          <p className="dialog-intro">Accepted quantities are reserved now. They remain on hand until the shipment is dispatched.</p>
          {error && <div className="form-alert manufacturer-alert" role="alert">{error}</div>}
          <form className="manufacturer-form" onSubmit={submitResponse}>
            <div className="order-response-lines">{selectedOrder.lines.map((line) => <div className="order-response-line" key={line.id}>
              <span className="response-product"><strong>{line.productName}</strong><small>{line.sku} · requested {line.requestedQuantity} {line.unitOfMeasure} · available now {line.currentAvailableQuantity} {line.unitOfMeasure}</small></span>
              <label><span>Accept</span><input type="number" min="0" max={Math.min(line.requestedQuantity, line.currentAvailableQuantity)} step="1" required value={responseQuantities[line.id] ?? "0"} onChange={(event) => setResponseQuantities((current) => ({ ...current, [line.id]: event.target.value }))} aria-label={"Accepted quantity for " + line.productName} /></label>
            </div>)}</div>
            <div className="response-reject-row"><span><AlertCircle size={14} /> Set every accepted quantity to 0 to reject the whole order.</span><button className="text-action" type="button" onClick={() => setResponseQuantities(Object.fromEntries(selectedOrder.lines.map((line) => [line.id, "0"]))) }>Reject all</button></div>
            <label className="form-field"><span>Response reason{responseNeedsNote ? " (required)" : " (optional)"}</span><textarea value={responseNote} onChange={(event) => setResponseNote(event.target.value)} rows={3} maxLength={1000} minLength={responseNeedsNote ? 3 : undefined} required={responseNeedsNote} placeholder={responseNeedsNote ? "Explain any reduced or rejected quantity" : "Add a note for the Wholesale business"} /></label>
            <div className="stock-ledger-note">A reduced or rejected quantity needs a reason. The order status becomes Accepted, Partially accepted, or Rejected based on these quantities.</div>
            <div className="dialog-footer"><button className="button button-secondary" type="button" onClick={() => !responding && setResponseOpen(false)}>Cancel</button><button className="button button-primary" type="submit" disabled={responding}><Check size={15} />{responding ? "Saving response…" : "Save order response"}</button></div>
          </form>
        </section>
      </div>}
    </div>
  );
}
