import { useCallback, useEffect, useMemo, useState } from "react";
import { ArrowDown, ArrowUp, Building2, CalendarClock, Check, Clipboard, ClipboardList, Link2, PackageCheck, Plus, Truck, X } from "lucide-react";
import { useAuth } from "../auth/AuthProvider.jsx";
import { api } from "../lib/api.js";
import { formatDateOnly } from "../lib/dates.js";
import { useWorkspaceRealtimeRefresh } from "../hooks/useWorkspaceRealtimeRefresh.js";

const statusLabels = { SUBMITTED: "Submitted", ACCEPTED: "Accepted", PARTIALLY_ACCEPTED: "Partially accepted", REJECTED: "Rejected", PREPARING: "Preparing", DISPATCHED: "Dispatched", IN_TRANSIT: "In transit", DELIVERED: "Delivered", RECEIVED: "Received" };
function label(status) { return statusLabels[status] || status; }
function formatDate(value) { const date = new Date(value); return Number.isNaN(date.getTime()) ? "Date unavailable" : new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(date); }

export default function WholesaleRetailerOrdersPage() {
  const { user } = useAuth();
  const canReview = ["OWNER", "MANAGER", "SALES"].includes(user.jobRole);
  const canFulfill = ["OWNER", "MANAGER", "SALES", "WAREHOUSE"].includes(user.jobRole);
  const [tab, setTab] = useState("orders");
  const [orders, setOrders] = useState([]);
  const [retailers, setRetailers] = useState([]);
  const [invitations, setInvitations] = useState([]);
  const [warehouses, setWarehouses] = useState([]);
  const [inventory, setInventory] = useState([]);
  const [loading, setLoading] = useState(true);
  const [selectedId, setSelectedId] = useState("");
  const [selectedOrder, setSelectedOrder] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [inviteUrl, setInviteUrl] = useState("");
  const [copied, setCopied] = useState(false);
  const [creatingInvite, setCreatingInvite] = useState(false);
  const [revokingId, setRevokingId] = useState("");
  const [reviewOpen, setReviewOpen] = useState(false);
  const [decision, setDecision] = useState("ACCEPT");
  const [warehouseId, setWarehouseId] = useState("");
  const [acceptedQuantities, setAcceptedQuantities] = useState({});
  const [responseNote, setResponseNote] = useState("");
  const [savingReview, setSavingReview] = useState(false);
  const [shipmentOpen, setShipmentOpen] = useState(false);
  const [carrier, setCarrier] = useState("");
  const [tracking, setTracking] = useState("");
  const [eta, setEta] = useState("");
  const [shipmentNote, setShipmentNote] = useState("");
  const [savingShipment, setSavingShipment] = useState(false);
  const [actionId, setActionId] = useState("");
  const [statusOpen, setStatusOpen] = useState(false);
  const [nextStatus, setNextStatus] = useState("");
  const [statusLocation, setStatusLocation] = useState("");
  const [statusNote, setStatusNote] = useState("");

  const loadPage = useCallback(async () => {
    const [orderResult, retailerResult, inviteResult, warehouseResult, inventoryResult] = await Promise.all([
      api.wholesaleRetailerOrders(), api.wholesaleRetailers(), api.wholesaleRetailerInvitations(), api.wholesaleWarehouses(), api.wholesaleInventory(),
    ]);
    setOrders(orderResult.orders);
    setRetailers(retailerResult.retailers);
    setInvitations(inviteResult.invitations);
    setWarehouses(warehouseResult.warehouses);
    setInventory(inventoryResult.products);
  }, []);

  useEffect(() => {
    let active = true;
    loadPage().catch((requestError) => { if (active) setError(requestError.message); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [loadPage]);

  const activeWarehouses = warehouses.filter((warehouse) => warehouse.isActive);
  const availableForLine = (line, targetWarehouseId = warehouseId) => inventory.find((item) => item.warehouseId === targetWarehouseId && item.productId === line.productId && item.manufacturerOrganizationId === line.manufacturerOrganizationId)?.availableQuantity || 0;
  const submittedCount = orders.filter((order) => order.status === "SUBMITTED").length;
  const activeOrderCount = orders.filter((order) => !["REJECTED", "RECEIVED"].includes(order.status)).length;

  async function refreshOrder(orderId = selectedId) {
    await loadPage();
    if (orderId) {
      const result = await api.wholesaleRetailerOrder(orderId);
      setSelectedOrder(result.order);
      setSelectedId(orderId);
    }
  }

  useWorkspaceRealtimeRefresh(async () => {
    try {
      await loadPage();
      if (selectedId) {
        const result = await api.wholesaleRetailerOrder(selectedId);
        setSelectedOrder(result.order);
      }
    } catch (requestError) {
      setError(requestError.message);
    }
  });

  async function openOrder(orderId) {
    if (selectedId === orderId) { setSelectedId(""); setSelectedOrder(null); return; }
    setSelectedId(orderId);
    setSelectedOrder(null);
    setError("");
    setDetailLoading(true);
    try { setSelectedOrder((await api.wholesaleRetailerOrder(orderId)).order); }
    catch (requestError) { setError(requestError.message); }
    finally { setDetailLoading(false); }
  }

  async function createInvitation() {
    setCreatingInvite(true);
    setError("");
    setNotice("");
    setInviteUrl("");
    try {
      const result = await api.createWholesaleRetailerInvitation();
      setInviteUrl(result.invitation.inviteUrl);
      setNotice("Invitation created. Copy the link below and share it with the Retailer business.");
      await loadPage();
    } catch (requestError) { setError(requestError.message); }
    finally { setCreatingInvite(false); }
  }

  async function copyInvitation() {
    try { await navigator.clipboard.writeText(inviteUrl); setCopied(true); }
    catch { setNotice("Select and copy the invitation link below."); }
  }

  async function revokeInvitation(id) {
    setRevokingId(id);
    setError("");
    try {
      await api.revokeWholesaleRetailerInvitation(id);
      setNotice("Invitation revoked. That link can no longer connect a Retailer.");
      await loadPage();
    } catch (requestError) { setError(requestError.message); }
    finally { setRevokingId(""); }
  }

  function openReview(order) {
    if (!order) return;
    const firstWarehouse = activeWarehouses[0]?.id || "";
    setWarehouseId(firstWarehouse);
    setAcceptedQuantities(Object.fromEntries(order.lines.map((line) => [line.id, String(Math.min(line.requestedQuantity, availableForLine(line, firstWarehouse)))])));
    setDecision("ACCEPT");
    setResponseNote("");
    setError("");
    setReviewOpen(true);
  }

  function changeWarehouse(id) {
    setWarehouseId(id);
    setAcceptedQuantities(Object.fromEntries((selectedOrder?.lines || []).map((line) => [line.id, String(Math.min(line.requestedQuantity, availableForLine(line, id)))])));
  }

  async function submitReview(event) {
    event.preventDefault();
    if (!selectedOrder) return;
    setSavingReview(true);
    setError("");
    try {
      const result = await api.respondToRetailerOrder(selectedOrder.id, {
        decision,
        warehouseId: decision === "ACCEPT" ? warehouseId : null,
        responseNote,
        lines: selectedOrder.lines.map((line) => ({ lineId: line.id, acceptedQuantity: decision === "REJECT" ? 0 : Number(acceptedQuantities[line.id] || 0) })),
      });
      setReviewOpen(false);
      setNotice(result.order.status === "REJECTED" ? "Order declined and the Retailer was updated." : "Order confirmed. Accepted quantities are reserved in " + result.order.warehouseName + ".");
      await refreshOrder(selectedOrder.id);
    } catch (requestError) { setError(requestError.message); }
    finally { setSavingReview(false); }
  }

  function openShipmentDialog() {
    setCarrier(""); setTracking(""); setEta(""); setShipmentNote(""); setError(""); setShipmentOpen(true);
  }

  async function createShipment(event) {
    event.preventDefault();
    if (!selectedOrder) return;
    setSavingShipment(true);
    setError("");
    try {
      const result = await api.createRetailerOrderShipment(selectedOrder.id, { transporterName: carrier, trackingReference: tracking, estimatedDeliveryDate: eta || undefined, note: shipmentNote });
      setShipmentOpen(false);
      setNotice("Shipment " + result.shipment.shipmentNumber + " is ready. Reserved stock will be deducted when dispatched.");
      await refreshOrder(selectedOrder.id);
    } catch (requestError) { setError(requestError.message); }
    finally { setSavingShipment(false); }
  }

  async function dispatchShipment(shipment) {
    setActionId(shipment.id); setError(""); setNotice("");
    try { await api.dispatchRetailerShipment(shipment.id); setNotice("Shipment dispatched. Shipped stock was deducted and its reservation released."); await refreshOrder(selectedOrder.id); }
    catch (requestError) { setError(requestError.message); }
    finally { setActionId(""); }
  }

  async function updateShipmentStatus(event) {
    event.preventDefault();
    if (!selectedOrder?.shipment) return;
    setSavingShipment(true); setError("");
    try {
      await api.updateRetailerShipmentStatus(selectedOrder.shipment.id, { status: nextStatus, location: statusLocation, note: statusNote });
      setStatusOpen(false); setNotice("Shipment status updated to " + label(nextStatus) + "."); await refreshOrder(selectedOrder.id);
    } catch (requestError) { setError(requestError.message); }
    finally { setSavingShipment(false); }
  }

  const sortedOrders = useMemo(() => orders, [orders]);

  return (
    <div className="manufacturer-page wholesale-retailer-orders-page">
      <div className="dashboard-heading-row"><div><div className="eyebrow">RETAILER NETWORK</div><h1>Retailer orders</h1><p>Connect Retailer businesses, review their requests, reserve stock, and dispatch orders.</p></div>{canReview && <button className="button button-primary" type="button" onClick={createInvitation} disabled={creatingInvite}><Plus size={15} />{creatingInvite ? "Creating link…" : "Invite retailer"}</button>}</div>
      {notice && <div className="team-notice" role="status">{notice}</div>}
      {error && !reviewOpen && !shipmentOpen && !statusOpen && <div className="form-alert manufacturer-alert" role="alert">{error}</div>}
      {inviteUrl && <section className="team-panel connection-invite-card"><div className="team-panel-heading"><span className="team-panel-icon"><Link2 size={19} /></span><div><h2>Share this one-time invitation</h2><p>It expires in 7 days and can be accepted once by a Retailer owner or buyer.</p></div></div><div className="invite-link-row"><input aria-label="Retailer invitation link" readOnly value={inviteUrl} onFocus={(event) => event.target.select()} /><button className="button button-secondary" type="button" onClick={copyInvitation}>{copied ? <Check size={16} /> : <Clipboard size={16} />}{copied ? "Copied" : "Copy link"}</button></div></section>}
      <div className="retailer-tabs" role="tablist" aria-label="Retailer workspace sections"><button className={tab === "orders" ? "active" : ""} type="button" role="tab" aria-selected={tab === "orders"} onClick={() => setTab("orders")}>Orders</button><button className={tab === "retailers" ? "active" : ""} type="button" role="tab" aria-selected={tab === "retailers"} onClick={() => setTab("retailers")}>Connected retailers <span>{retailers.length}</span></button></div>
      {tab === "orders" ? <>
        <section className="manufacturer-stat-grid manufacturer-stat-grid-3"><article className="manufacturer-stat-card"><span className="manufacturer-stat-icon"><ClipboardList size={18} /></span><div><small>ORDERS</small><strong>{loading ? "—" : orders.length}</strong></div></article><article className="manufacturer-stat-card"><span className="manufacturer-stat-icon"><CalendarClock size={18} /></span><div><small>AWAITING REVIEW</small><strong>{loading ? "—" : submittedCount}</strong></div></article><article className="manufacturer-stat-card"><span className="manufacturer-stat-icon"><Truck size={18} /></span><div><small>ACTIVE ORDERS</small><strong>{loading ? "—" : activeOrderCount}</strong></div></article></section>
        <section className="retailer-order-list">{loading ? <div className="manufacturer-panel"><div className="manufacturer-empty">Loading retailer orders…</div></div> : sortedOrders.length === 0 ? <div className="manufacturer-panel"><div className="manufacturer-empty-state"><span className="empty-state-icon"><ClipboardList size={22} /></span><h3>No retailer orders yet</h3><p>Invite a Retailer business. Submitted orders will appear here for review.</p>{canReview && <button className="button button-primary" type="button" onClick={() => setTab("retailers")}>Connect a retailer</button>}</div></div> : sortedOrders.map((order) => {
          const expanded = selectedId === order.id;
          const detail = expanded ? selectedOrder : null;
          const shipment = detail?.shipment;
          return <article className={"shipment-card retailer-order-card" + (expanded ? " expanded" : "")} key={order.id}>
            <button className="shipment-summary retailer-order-summary" type="button" onClick={() => openOrder(order.id)} aria-expanded={expanded}><span className="purchase-order-icon"><ClipboardList size={18} /></span><span className="shipment-main"><strong>{order.orderNumber}</strong><small>{order.counterpartName} · {formatDate(order.createdAt)}</small></span><span className="shipment-quantity"><strong>{order.lineCount} {order.lineCount === 1 ? "product" : "products"}</strong><small>{order.acceptedQuantity} accepted · {order.dispatchedQuantity} dispatched</small></span><span className={"purchase-order-status retailer-status retailer-status-" + order.status.toLowerCase().replaceAll("_", "-")}>{label(order.status)}</span><span className="purchase-order-expand">{expanded ? <ArrowUp size={16} /> : <ArrowDown size={16} />}</span></button>
            {expanded && <div className="shipment-detail">{detailLoading ? <div className="manufacturer-empty">Loading order details…</div> : detail ? <>
              <div className="shipment-detail-heading"><div><h2>{detail.orderNumber}</h2><p>Retailer · {detail.counterpartName}</p></div><span className={"purchase-order-status retailer-status retailer-status-" + detail.status.toLowerCase().replaceAll("_", "-")}>{label(detail.status)}</span></div>
              <div className="shipment-meta-grid retailer-order-meta"><div><small>SHIP TO</small><strong>{[detail.recipientName, detail.deliveryAddressLine1, detail.deliveryAddressLine2, detail.deliveryCity, detail.deliveryState, detail.deliveryPostalCode].filter(Boolean).join(", ")}</strong></div><div><small>CONTACT</small><strong>{detail.deliveryPhone || "Not provided"}</strong></div><div><small>FULFILLING WAREHOUSE</small><strong>{detail.warehouseName || "Not selected"}</strong></div><div><small>SUBMITTED</small><strong>{formatDate(detail.createdAt)}</strong></div></div>
              {detail.note && <div className="purchase-order-note"><strong>Retailer note</strong><p>{detail.note}</p></div>}{detail.responseNote && <div className="purchase-order-note"><strong>Wholesale response</strong><p>{detail.responseNote}</p></div>}
              <div className="manufacturer-table-wrap"><table className="manufacturer-table"><thead><tr><th>PRODUCT</th><th>SKU</th><th>REQUESTED</th><th>AVAILABLE</th><th>ACCEPTED</th><th>DISPATCHED</th></tr></thead><tbody>{detail.lines.map((line) => <tr key={line.id}><td><div className="movement-product"><strong>{line.productName}</strong><small>{line.packSize || "Pack size not set"}</small></div></td><td className="catalog-mono">{line.sku}</td><td>{line.requestedQuantity.toLocaleString()} {line.unitOfMeasure}</td><td>{detail.warehouseId ? availableForLine(line, detail.warehouseId) : "—"} {line.unitOfMeasure}</td><td>{line.acceptedQuantity.toLocaleString()} {line.unitOfMeasure}</td><td>{line.dispatchedQuantity.toLocaleString()} {line.unitOfMeasure}</td></tr>)}</tbody></table></div>
              <div className="shipment-timeline"><h3>Order history</h3>{detail.events.map((event) => <article className="shipment-event" key={event.id}><span className="shipment-event-marker" /><div><strong>{label(event.status)}</strong><small>{formatDate(event.createdAt)} · {event.actorName}</small>{event.note && <p>{event.note}</p>}</div></article>)}</div>
              <div className="purchase-order-action-row shipment-action-row"><p>{detail.status === "SUBMITTED" ? "Review quantities against stock in a warehouse." : shipment ? "Shipment updates are visible to the Retailer." : "Prepare the accepted quantities for dispatch."}</p><div className="shipment-actions">
                {canReview && detail.status === "SUBMITTED" && <button className="button button-primary" type="button" onClick={() => openReview(detail)}><Check size={15} /> Review order</button>}
                {canFulfill && ["ACCEPTED", "PARTIALLY_ACCEPTED"].includes(detail.status) && !shipment && <button className="button button-primary" type="button" onClick={openShipmentDialog}><Truck size={15} /> Prepare shipment</button>}
                {canFulfill && shipment?.status === "PREPARING" && <button className="button button-primary" type="button" disabled={actionId === shipment.id} onClick={() => dispatchShipment(shipment)}><Check size={15} />{actionId === shipment.id ? "Dispatching…" : "Dispatch order"}</button>}
                {canFulfill && shipment?.status === "DISPATCHED" && <button className="button button-primary" type="button" onClick={() => { setNextStatus("IN_TRANSIT"); setStatusLocation(""); setStatusNote(""); setStatusOpen(true); }}><Truck size={15} /> Mark in transit</button>}
                {canFulfill && shipment?.status === "IN_TRANSIT" && <button className="button button-primary" type="button" onClick={() => { setNextStatus("DELIVERED"); setStatusLocation(""); setStatusNote(""); setStatusOpen(true); }}><PackageCheck size={15} /> Mark delivered</button>}
              </div></div>
              {shipment && <section className="retailer-delivery-card"><div className="shipment-detail-heading"><div><h3><PackageCheck size={15} /> Shipment {shipment.shipmentNumber}</h3><p>{shipment.transporterName} · {shipment.trackingReference || "No tracking reference"}</p></div><span className={"purchase-order-status shipment-status shipment-status-" + shipment.status.toLowerCase().replaceAll("_", "-")}>{label(shipment.status)}</span></div><div className="shipment-meta-grid"><div><small>ESTIMATED DELIVERY</small><strong>{formatDateOnly(shipment.estimatedDeliveryDate)}</strong></div><div><small>DISPATCHED FROM</small><strong>{shipment.warehouseName}</strong></div></div><div className="shipment-timeline"><h3>Delivery timeline</h3>{shipment.events.map((event) => <article className="shipment-event" key={event.id}><span className="shipment-event-marker" /><div><strong>{label(event.status)}</strong><small>{formatDate(event.createdAt)} · {event.actorName}{event.location ? " · " + event.location : ""}</small>{event.note && <p>{event.note}</p>}</div></article>)}</div></section>}
            </> : null}</div>}
          </article>;
        })}</section>
      </> : <section className="retailer-connection-content">
        <section className="team-panel"><div className="team-panel-heading team-list-heading"><span className="team-panel-icon"><Building2 size={19} /></span><div><h2>Connected Retailers <span className="member-count">{loading ? "—" : retailers.length}</span></h2><p>Retailers can browse available warehouse stock and send orders to this Wholesale workspace.</p></div></div>{loading ? <div className="team-loading">Loading connected retailers…</div> : retailers.length === 0 ? <div className="connection-empty"><span className="empty-state-icon"><Building2 size={21} /></span><h3>No Retailers connected</h3><p>Create and share an invitation link with a Retailer owner or buyer. The connection starts after they accept it.</p></div> : <div className="connection-list">{retailers.map((retailer) => <div className="connection-row" key={retailer.id}><span className="connection-avatar"><Building2 size={16} /></span><span className="connection-main"><strong>{retailer.retailerName}</strong><small>{retailer.orderCount} {retailer.orderCount === 1 ? "order" : "orders"} · connected {formatDate(retailer.connectedAt)}</small></span><span className="connection-state"><span /> Connected</span></div>)}</div>}</section>
        {canReview && <section className="team-panel"><div className="team-panel-heading team-list-heading"><span className="team-panel-icon"><Link2 size={19} /></span><div><h2>Pending invitations <span className="member-count">{invitations.length}</span></h2><p>Links that have not been accepted or revoked.</p></div></div>{invitations.length === 0 ? <div className="team-empty">There are no pending Retailer invitations.</div> : <div className="pending-list">{invitations.map((invitation) => <div className="pending-invitation" key={invitation.id}><div className="pending-person"><strong>Retailer business invitation</strong><span>Created {formatDate(invitation.createdAt)}</span></div><div className="pending-meta"><span>Expires {formatDate(invitation.expiresAt)}</span><button className="revoke-button" type="button" disabled={revokingId === invitation.id} onClick={() => revokeInvitation(invitation.id)}><X size={14} />{revokingId === invitation.id ? "Revoking…" : "Revoke"}</button></div></div>)}</div>}</section>}
      </section>}

      {reviewOpen && selectedOrder && <div className="dialog-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget && !savingReview) setReviewOpen(false); }}><section className="manufacturer-dialog retailer-review-dialog" role="dialog" aria-modal="true" aria-labelledby="retailer-review-title"><div className="dialog-heading"><div><span className="eyebrow">WHOLESALE REVIEW</span><h2 id="retailer-review-title">Review {selectedOrder.orderNumber}</h2></div><button className="dialog-close" type="button" onClick={() => !savingReview && setReviewOpen(false)} aria-label="Close"><X size={18} /></button></div><p className="dialog-intro">Choose a warehouse and accept the quantities available there, or decline the request.</p>{error && <div className="form-alert manufacturer-alert" role="alert">{error}</div>}<form className="manufacturer-form" onSubmit={submitReview}><label className="form-field"><span>Decision</span><select value={decision} onChange={(event) => setDecision(event.target.value)}><option value="ACCEPT">Accept available quantities</option><option value="REJECT">Reject this order</option></select></label>{decision === "ACCEPT" && <><label className="form-field"><span>Fulfillment warehouse</span><select value={warehouseId} onChange={(event) => changeWarehouse(event.target.value)} required>{activeWarehouses.map((warehouse) => <option key={warehouse.id} value={warehouse.id}>{warehouse.name} · {warehouse.city}</option>)}</select></label>{activeWarehouses.length === 0 && <div className="form-alert manufacturer-alert" role="alert">Add an active warehouse before accepting an order.</div>}<div className="shipment-prepare-lines">{selectedOrder.lines.map((line) => <div className="shipment-prepare-line" key={line.id}><span><strong>{line.productName}</strong><small>{line.sku} · requested {line.requestedQuantity} · {availableForLine(line)} available in this warehouse</small></span><label><span>Accept</span><input type="number" min="0" max={Math.min(line.requestedQuantity, availableForLine(line))} step="1" value={acceptedQuantities[line.id] ?? "0"} onChange={(event) => setAcceptedQuantities((current) => ({ ...current, [line.id]: event.target.value }))} disabled={!warehouseId} /></label></div>)}</div></>}{decision === "REJECT" && <div className="stock-ledger-note">No stock will be reserved for a rejected order.</div>}<label className="form-field"><span>Response note <small>Optional</small></span><textarea value={responseNote} onChange={(event) => setResponseNote(event.target.value)} rows={3} maxLength={1000} placeholder="Explain any partial quantities or decision" /></label><div className="stock-ledger-note">Accepted quantities are reserved in the selected warehouse now. On-hand stock is reduced only when the shipment is dispatched.</div><div className="dialog-footer"><button className="button button-secondary" type="button" onClick={() => !savingReview && setReviewOpen(false)}>Cancel</button><button className="button button-primary" type="submit" disabled={savingReview || (decision === "ACCEPT" && (!warehouseId || !selectedOrder.lines.some((line) => Number(acceptedQuantities[line.id] || 0) > 0)))}><Check size={15} />{savingReview ? "Saving…" : decision === "REJECT" ? "Reject order" : "Confirm quantities"}</button></div></form></section></div>}

      {shipmentOpen && selectedOrder && <div className="dialog-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget && !savingShipment) setShipmentOpen(false); }}><section className="manufacturer-dialog shipment-small-dialog" role="dialog" aria-modal="true" aria-labelledby="retailer-shipment-title"><div className="dialog-heading"><div><span className="eyebrow">OUTBOUND DELIVERY</span><h2 id="retailer-shipment-title">Prepare shipment</h2></div><button className="dialog-close" type="button" onClick={() => !savingShipment && setShipmentOpen(false)} aria-label="Close"><X size={18} /></button></div><p className="dialog-intro">Accepted quantities will be included from {selectedOrder.warehouseName}.</p>{error && <div className="form-alert manufacturer-alert" role="alert">{error}</div>}<form className="manufacturer-form" onSubmit={createShipment}><label className="form-field"><span>Transporter / carrier</span><input value={carrier} onChange={(event) => setCarrier(event.target.value)} minLength={2} maxLength={100} required /></label><label className="form-field"><span>Tracking reference <small>Optional</small></span><input value={tracking} onChange={(event) => setTracking(event.target.value)} maxLength={120} /></label><label className="form-field"><span>Estimated delivery <small>Optional</small></span><input type="date" value={eta} onChange={(event) => setEta(event.target.value)} /></label><label className="form-field"><span>Shipment note <small>Optional</small></span><textarea value={shipmentNote} onChange={(event) => setShipmentNote(event.target.value)} rows={2} maxLength={1000} /></label><div className="stock-ledger-note">Preparing does not change stock. Dispatch deducts on-hand quantity and releases the matching reservation.</div><div className="dialog-footer"><button className="button button-secondary" type="button" onClick={() => !savingShipment && setShipmentOpen(false)}>Cancel</button><button className="button button-primary" type="submit" disabled={savingShipment}>{savingShipment ? "Preparing…" : "Prepare shipment"}</button></div></form></section></div>}

      {statusOpen && <div className="dialog-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget && !savingShipment) setStatusOpen(false); }}><section className="manufacturer-dialog shipment-small-dialog" role="dialog" aria-modal="true" aria-labelledby="retailer-status-title"><div className="dialog-heading"><div><span className="eyebrow">DELIVERY UPDATE</span><h2 id="retailer-status-title">Mark {label(nextStatus).toLowerCase()}</h2></div><button className="dialog-close" type="button" onClick={() => !savingShipment && setStatusOpen(false)} aria-label="Close"><X size={18} /></button></div>{error && <div className="form-alert manufacturer-alert" role="alert">{error}</div>}<form className="manufacturer-form" onSubmit={updateShipmentStatus}><label className="form-field"><span>Current location <small>Optional</small></span><input value={statusLocation} onChange={(event) => setStatusLocation(event.target.value)} maxLength={200} placeholder="City, depot, or checkpoint" /></label><label className="form-field"><span>Update note <small>Optional</small></span><textarea value={statusNote} onChange={(event) => setStatusNote(event.target.value)} rows={3} maxLength={1000} /></label><div className="dialog-footer"><button className="button button-secondary" type="button" onClick={() => !savingShipment && setStatusOpen(false)}>Cancel</button><button className="button button-primary" type="submit" disabled={savingShipment}><Check size={15} />Save update</button></div></form></section></div>}
    </div>
  );
}
