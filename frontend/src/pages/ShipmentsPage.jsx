import { useCallback, useEffect, useMemo, useState } from "react";
import { AlertCircle, ArrowDown, ArrowUp, CalendarClock, Check, ClipboardList, MapPin, PackageCheck, Plus, Truck, X } from "lucide-react";
import { Link } from "react-router-dom";
import { useAuth } from "../auth/AuthProvider.jsx";
import { api } from "../lib/api.js";
import { formatDateOnly } from "../lib/dates.js";
import { useWorkspaceRealtimeRefresh } from "../hooks/useWorkspaceRealtimeRefresh.js";

const statusLabels = {
  PREPARING: "Preparing",
  DISPATCHED: "Dispatched",
  IN_TRANSIT: "In transit",
  DELIVERED: "Delivered",
  PARTIALLY_RECEIVED: "Partially received",
  RECEIVED: "Received",
};

function formatDate(value, dateOnly = false) {
  if (!value) return "Not set";
  if (dateOnly) return formatDateOnly(value);
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Date unavailable";
  return new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(date);
}

function statusLabel(status) {
  return statusLabels[status] || status;
}

function shipmentApi(isManufacturer) {
  return isManufacturer
    ? { list: api.manufacturerShipments, detail: api.manufacturerShipment }
    : { list: api.wholesaleShipments, detail: api.wholesaleShipment };
}

export default function ShipmentsPage() {
  const { user } = useAuth();
  const isManufacturer = user.businessType === "MANUFACTURER";
  const canDispatch = isManufacturer && ["OWNER", "MANAGER", "DISPATCH"].includes(user.jobRole);
  const canUpdateStatus = canDispatch;
  const canReceive = !isManufacturer && ["OWNER", "MANAGER", "WAREHOUSE"].includes(user.jobRole);
  const [shipments, setShipments] = useState([]);
  const [loading, setLoading] = useState(true);
  const [selectedId, setSelectedId] = useState("");
  const [selectedShipment, setSelectedShipment] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [actionId, setActionId] = useState("");

  const [createOpen, setCreateOpen] = useState(false);
  const [eligibleOrders, setEligibleOrders] = useState([]);
  const [eligibleLoading, setEligibleLoading] = useState(false);
  const [selectedOrderId, setSelectedOrderId] = useState("");
  const [shipmentQuantities, setShipmentQuantities] = useState({});
  const [transporterName, setTransporterName] = useState("");
  const [trackingReference, setTrackingReference] = useState("");
  const [estimatedDeliveryDate, setEstimatedDeliveryDate] = useState("");
  const [shipmentNote, setShipmentNote] = useState("");
  const [savingShipment, setSavingShipment] = useState(false);

  const [statusOpen, setStatusOpen] = useState(false);
  const [nextStatus, setNextStatus] = useState("");
  const [statusLocation, setStatusLocation] = useState("");
  const [statusNote, setStatusNote] = useState("");
  const [savingStatus, setSavingStatus] = useState(false);

  const [receiptOpen, setReceiptOpen] = useState(false);
  const [receiptWarehouses, setReceiptWarehouses] = useState([]);
  const [receiptWarehouseId, setReceiptWarehouseId] = useState("");
  const [receiptWarehousesLoading, setReceiptWarehousesLoading] = useState(false);
  const [receiptQuantities, setReceiptQuantities] = useState({});
  const [receiptLocation, setReceiptLocation] = useState("");
  const [receiptNote, setReceiptNote] = useState("");
  const [savingReceipt, setSavingReceipt] = useState(false);

  const loadShipments = useCallback(async () => {
    const result = await shipmentApi(isManufacturer).list();
    setShipments(result.shipments);
    return result.shipments;
  }, [isManufacturer]);

  useEffect(() => {
    let active = true;
    loadShipments().catch((requestError) => { if (active) setError(requestError.message); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [loadShipments]);

  useWorkspaceRealtimeRefresh(async () => {
    try {
      await loadShipments();
      if (selectedId) {
        const result = await shipmentApi(isManufacturer).detail(selectedId);
        setSelectedShipment(result.shipment);
      }
    } catch (requestError) {
      setError(requestError.message);
    }
  });

  const selectedOrder = eligibleOrders.find((order) => order.id === selectedOrderId) || null;
  const activeCount = shipments.filter((shipment) => !["RECEIVED"].includes(shipment.status)).length;
  const inTransitCount = shipments.filter((shipment) => shipment.status === "IN_TRANSIT").length;
  const receivedCount = shipments.filter((shipment) => shipment.status === "RECEIVED").length;
  const sortedShipments = useMemo(() => shipments, [shipments]);

  async function openCreateShipment() {
    setError("");
    setNotice("");
    setEligibleOrders([]);
    setSelectedOrderId("");
    setShipmentQuantities({});
    setTransporterName("");
    setTrackingReference("");
    setEstimatedDeliveryDate("");
    setShipmentNote("");
    setEligibleLoading(true);
    setCreateOpen(true);
    try {
      const result = await api.manufacturerPurchaseOrders();
      const acceptedOrders = result.orders.filter((order) => ["ACCEPTED", "PARTIALLY_ACCEPTED"].includes(order.status));
      const details = await Promise.all(acceptedOrders.map(async (order) => {
        try {
          const detailResult = await api.manufacturerPurchaseOrder(order.id);
          const detail = detailResult.order;
          const lines = detail.lines.map((line) => ({
            ...line,
            remainingQuantity: Math.max(0, Number(line.acceptedQuantity || 0) - Number(line.dispatchedQuantity || 0) - Number(line.preparingShipmentQuantity || 0)),
          }));
          return { ...detail, poNumber: order.poNumber, wholesaleName: order.wholesaleName, lines };
        } catch {
          return null;
        }
      }));
      const available = details.filter((order) => order?.lines.some((line) => line.remainingQuantity > 0));
      setEligibleOrders(available);
      if (available[0]) {
        setSelectedOrderId(available[0].id);
        setShipmentQuantities(Object.fromEntries(available[0].lines.map((line) => [line.id, String(line.remainingQuantity)])));
      }
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setEligibleLoading(false);
    }
  }

  function changeOrder(orderId) {
    setSelectedOrderId(orderId);
    const order = eligibleOrders.find((item) => item.id === orderId);
    setShipmentQuantities(Object.fromEntries((order?.lines || []).map((line) => [line.id, String(line.remainingQuantity)])));
  }

  async function openShipment(shipmentId) {
    if (selectedId === shipmentId) {
      setSelectedId("");
      setSelectedShipment(null);
      return;
    }
    setSelectedId(shipmentId);
    setSelectedShipment(null);
    setError("");
    setDetailLoading(true);
    try {
      const result = await shipmentApi(isManufacturer).detail(shipmentId);
      setSelectedShipment(result.shipment);
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setDetailLoading(false);
    }
  }

  async function refreshSelected(shipmentId = selectedId) {
    await loadShipments();
    if (shipmentId) {
      const result = await shipmentApi(isManufacturer).detail(shipmentId);
      setSelectedShipment(result.shipment);
      setSelectedId(shipmentId);
    }
  }

  async function createShipment(event) {
    event.preventDefault();
    if (!selectedOrder) return;
    const lines = selectedOrder.lines.map((line) => ({
      purchaseOrderLineId: line.id,
      quantity: Number(shipmentQuantities[line.id] || 0),
    })).filter((line) => line.quantity > 0);
    setSavingShipment(true);
    setError("");
    setNotice("");
    try {
      const result = await api.createManufacturerShipment(selectedOrder.id, {
        transporterName,
        trackingReference,
        estimatedDeliveryDate: estimatedDeliveryDate || undefined,
        note: shipmentNote,
        lines,
      });
      setCreateOpen(false);
      setNotice("Shipment " + result.shipment.shipmentNumber + " is ready for dispatch. Stock is still reserved until you mark it dispatched.");
      await refreshSelected(result.shipment.id);
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setSavingShipment(false);
    }
  }

  async function dispatchShipment(shipment) {
    setActionId(shipment.id);
    setError("");
    setNotice("");
    try {
      await api.dispatchManufacturerShipment(shipment.id);
      setNotice("Shipment dispatched. Shipped quantities were deducted from on-hand stock and their reservations were released.");
      await refreshSelected(shipment.id);
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setActionId("");
    }
  }

  function openStatusUpdate(status) {
    setNextStatus(status);
    setStatusLocation("");
    setStatusNote("");
    setError("");
    setStatusOpen(true);
  }

  async function saveStatusUpdate(event) {
    event.preventDefault();
    if (!selectedShipment) return;
    setSavingStatus(true);
    setError("");
    try {
      await api.updateManufacturerShipmentStatus(selectedShipment.id, { status: nextStatus, location: statusLocation, note: statusNote });
      setStatusOpen(false);
      setNotice("Shipment status updated to " + statusLabel(nextStatus) + ".");
      await refreshSelected(selectedShipment.id);
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setSavingStatus(false);
    }
  }

  async function openReceipt() {
    if (!selectedShipment) return;
    setReceiptQuantities(Object.fromEntries(selectedShipment.lines.map((line) => [line.id, "0"])));
    setReceiptLocation("");
    setReceiptNote("");
    setReceiptWarehouseId("");
    setReceiptWarehouses([]);
    setError("");
    setReceiptOpen(true);
    setReceiptWarehousesLoading(true);
    try {
      const result = await api.wholesaleWarehouses();
      const activeWarehouses = result.warehouses.filter((warehouse) => warehouse.isActive);
      setReceiptWarehouses(activeWarehouses);
      setReceiptWarehouseId(activeWarehouses[0]?.id || "");
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setReceiptWarehousesLoading(false);
    }
  }

  async function saveReceipt(event) {
    event.preventDefault();
    if (!selectedShipment) return;
    setSavingReceipt(true);
    setError("");
    try {
      const result = await api.recordWholesaleShipmentReceipt(selectedShipment.id, {
        warehouseId: receiptWarehouseId,
        location: receiptLocation,
        note: receiptNote,
        lines: selectedShipment.lines.map((line) => ({ shipmentLineId: line.id, quantity: Number(receiptQuantities[line.id] || 0) })),
      });
      setReceiptOpen(false);
      setNotice(result.status === "RECEIVED"
        ? "Receipt confirmed. The received quantities are now in the selected warehouse."
        : "Partial receipt recorded. The received quantities are now in the selected warehouse.");
      await refreshSelected(selectedShipment.id);
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setSavingReceipt(false);
    }
  }

  const hasReceiptQuantity = selectedShipment?.lines.some((line) => Number(receiptQuantities[line.id] || 0) > 0);
  const hasShipmentQuantity = selectedOrder?.lines.some((line) => Number(shipmentQuantities[line.id] || 0) > 0);

  return (
    <div className="shipment-page">
      <div className="dashboard-heading-row">
        <div>
          <div className="eyebrow">FULFILLMENT</div>
          <h1>{isManufacturer ? "Shipments" : "Inbound shipments"}</h1>
          <p>{isManufacturer ? "Prepare accepted orders, dispatch stock, and keep wholesale partners updated." : "Follow deliveries from connected manufacturers and record what arrives."}</p>
        </div>
        {canDispatch && <button className="button button-primary" type="button" onClick={openCreateShipment}><Plus size={15} /> Prepare shipment</button>}
      </div>

      {notice && <div className="team-notice" role="status">{notice}</div>}
      {error && !createOpen && !statusOpen && !receiptOpen && <div className="form-alert manufacturer-alert" role="alert">{error}</div>}

      <section className="manufacturer-stat-grid manufacturer-stat-grid-3 shipment-stat-grid" aria-label="Shipment summary">
        <article className="manufacturer-stat-card"><span className="manufacturer-stat-icon"><Truck size={18} /></span><div><small>OPEN SHIPMENTS</small><strong>{loading ? "—" : activeCount}</strong></div></article>
        <article className="manufacturer-stat-card"><span className="manufacturer-stat-icon"><CalendarClock size={18} /></span><div><small>IN TRANSIT</small><strong>{loading ? "—" : inTransitCount}</strong></div></article>
        <article className="manufacturer-stat-card"><span className="manufacturer-stat-icon"><PackageCheck size={18} /></span><div><small>RECEIVED</small><strong>{loading ? "—" : receivedCount}</strong></div></article>
      </section>

      <section className="shipment-list">
        {loading ? <div className="manufacturer-panel"><div className="manufacturer-empty">Loading shipments…</div></div> : sortedShipments.length === 0 ? (
          <div className="manufacturer-panel"><div className="manufacturer-empty-state"><span className="empty-state-icon"><Truck size={22} /></span><h3>{isManufacturer ? "No shipments prepared" : "No inbound shipments yet"}</h3><p>{isManufacturer ? "Accepted purchase orders with remaining quantities can be prepared for dispatch here." : "A supplier’s prepared and dispatched orders will appear here."}</p>{canDispatch && <button className="button button-primary" type="button" onClick={openCreateShipment}><Plus size={15} /> Prepare shipment</button>}</div></div>
        ) : sortedShipments.map((shipment) => {
          const expanded = selectedId === shipment.id;
          const detail = expanded ? selectedShipment : null;
          const counterpartName = isManufacturer ? shipment.wholesaleName : shipment.manufacturerName;
          return <article className={"shipment-card" + (expanded ? " expanded" : "")} key={shipment.id}>
            <button className="shipment-summary" type="button" onClick={() => openShipment(shipment.id)} aria-expanded={expanded}>
              <span className="purchase-order-icon"><Truck size={18} /></span>
              <span className="shipment-main"><strong>{shipment.shipmentNumber}</strong><small>{shipment.poNumber} · {counterpartName}</small></span>
              <span className="shipment-carrier"><small>TRANSPORTER</small><strong>{shipment.transporterName}</strong></span>
              <span className="shipment-quantity"><strong>{shipment.lineCount} {shipment.lineCount === 1 ? "product" : "products"}</strong><small>{shipment.receivedQuantity > 0 ? "Receipt recorded" : "Awaiting receipt"}</small></span>
              <span className={"purchase-order-status shipment-status shipment-status-" + shipment.status.toLowerCase().replaceAll("_", "-")}>{statusLabel(shipment.status)}</span>
              <span className="purchase-order-expand">{expanded ? <ArrowUp size={16} /> : <ArrowDown size={16} />}</span>
            </button>
            {expanded && <div className="shipment-detail">
              {detailLoading ? <div className="manufacturer-empty">Loading shipment details…</div> : detail ? <>
                <div className="shipment-detail-heading"><div><h2>{detail.shipmentNumber}</h2><p>Purchase order {detail.poNumber} · {detail.counterpartName}</p></div><span className={"purchase-order-status shipment-status shipment-status-" + detail.status.toLowerCase().replaceAll("_", "-")}>{statusLabel(detail.status)}</span></div>
                <div className="shipment-meta-grid">
                  <div><small>TRANSPORTER</small><strong>{detail.transporterName}</strong></div>
                  <div><small>TRACKING REFERENCE</small><strong>{detail.trackingReference || "Not provided"}</strong></div>
                  <div><small>ESTIMATED DELIVERY</small><strong>{formatDate(detail.estimatedDeliveryDate, true)}</strong></div>
                  <div><small>CREATED</small><strong>{formatDate(detail.createdAt)}</strong></div>
                </div>
                {detail.note && <div className="purchase-order-note"><strong>Shipment note</strong><p>{detail.note}</p></div>}
                <div className="manufacturer-table-wrap shipment-lines-wrap"><table className="manufacturer-table"><thead><tr><th>PRODUCT</th><th>SKU</th><th>PACK SIZE</th><th>SHIPPED</th><th>RECEIVED</th><th>REMAINING</th></tr></thead><tbody>{detail.lines.map((line) => <tr key={line.id}><td><div className="movement-product"><strong>{line.productName}</strong></div></td><td className="catalog-mono">{line.sku}</td><td>{line.packSize || "—"}</td><td><strong>{line.quantity.toLocaleString()} {line.unitOfMeasure}</strong></td><td>{line.receivedQuantity.toLocaleString()} {line.unitOfMeasure}</td><td>{line.remainingReceiptQuantity.toLocaleString()} {line.unitOfMeasure}</td></tr>)}</tbody></table></div>
                <div className="shipment-timeline"><h3>Shipment timeline</h3>{detail.events.map((event) => <article className="shipment-event" key={event.id}><span className="shipment-event-marker" /><div><strong>{statusLabel(event.status)}</strong><small>{formatDate(event.createdAt)} · {event.actorName}{event.location ? " · " + event.location : ""}</small>{event.note && <p>{event.note}</p>}</div></article>)}</div>
                {(canDispatch || canReceive) && <div className="purchase-order-action-row shipment-action-row">
                  <p>{isManufacturer && detail.status === "PREPARING" ? "Dispatching deducts shipped units from on-hand stock and releases their reservations." : isManufacturer ? "Record each carrier update so the wholesaler can follow the delivery." : detail.status === "DELIVERED" || detail.status === "PARTIALLY_RECEIVED" ? "Confirm the quantities physically received. Recorded units will be added to wholesale inventory." : "The manufacturer will update this shipment as it moves."}</p>
                  <div className="shipment-actions">
                    {canDispatch && detail.status === "PREPARING" && <button className="button button-primary" type="button" disabled={actionId === detail.id} onClick={() => dispatchShipment(detail)}><Check size={15} />{actionId === detail.id ? "Dispatching…" : "Mark dispatched"}</button>}
                    {canUpdateStatus && detail.status === "DISPATCHED" && <button className="button button-primary" type="button" onClick={() => openStatusUpdate("IN_TRANSIT")}><Truck size={15} /> Mark in transit</button>}
                    {canUpdateStatus && detail.status === "IN_TRANSIT" && <button className="button button-primary" type="button" onClick={() => openStatusUpdate("DELIVERED")}><PackageCheck size={15} /> Mark delivered</button>}
                    {canReceive && ["DELIVERED", "PARTIALLY_RECEIVED"].includes(detail.status) && <button className="button button-primary" type="button" onClick={openReceipt}><Check size={15} /> Record receipt</button>}
                  </div>
                </div>}
              </> : null}
            </div>}
          </article>;
        })}
      </section>

      {createOpen && isManufacturer && <div className="dialog-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget && !savingShipment) setCreateOpen(false); }}>
        <section className="manufacturer-dialog shipment-dialog" role="dialog" aria-modal="true" aria-labelledby="shipment-create-title">
          <div className="dialog-heading"><div><span className="eyebrow">MANUFACTURER DISPATCH</span><h2 id="shipment-create-title">Prepare a shipment</h2></div><button className="dialog-close" type="button" onClick={() => !savingShipment && setCreateOpen(false)} aria-label="Close"><X size={18} /></button></div>
          <p className="dialog-intro">Choose an accepted purchase order and the quantities to include. Stock remains reserved until you dispatch this shipment.</p>
          {error && <div className="form-alert manufacturer-alert" role="alert">{error}</div>}
          {eligibleLoading ? <div className="manufacturer-empty">Finding accepted orders…</div> : eligibleOrders.length === 0 ? <div className="manufacturer-empty-state compact-empty"><span className="empty-state-icon"><ClipboardList size={20} /></span><h3>No accepted quantities left to prepare</h3><p>Respond to a purchase order first, or dispatch any shipment already being prepared.</p></div> : <form className="manufacturer-form" onSubmit={createShipment}>
            <label className="form-field"><span>Purchase order</span><select value={selectedOrderId} onChange={(event) => changeOrder(event.target.value)} required>{eligibleOrders.map((order) => <option value={order.id} key={order.id}>{order.poNumber} · {order.wholesaleName}</option>)}</select></label>
            {selectedOrder && <div className="shipment-prepare-lines">{selectedOrder.lines.filter((line) => line.remainingQuantity > 0).map((line) => <div className="shipment-prepare-line" key={line.id}><span><strong>{line.productName}</strong><small>{line.sku} · accepted {line.acceptedQuantity} · {line.remainingQuantity} left to prepare</small></span><label><span>Ship now</span><input type="number" min="0" max={line.remainingQuantity} step="1" value={shipmentQuantities[line.id] ?? "0"} onChange={(event) => setShipmentQuantities((current) => ({ ...current, [line.id]: event.target.value }))} aria-label={"Quantity to ship for " + line.productName} /></label></div>)}</div>}
            <div className="manufacturer-form-grid shipment-form-grid">
              <label className="form-field"><span>Transporter / carrier</span><input value={transporterName} onChange={(event) => setTransporterName(event.target.value)} minLength={2} maxLength={100} required placeholder="Carrier name" /></label>
              <label className="form-field"><span>Tracking reference</span><input value={trackingReference} onChange={(event) => setTrackingReference(event.target.value)} maxLength={120} placeholder="Optional tracking number" /></label>
              <label className="form-field"><span>Estimated delivery</span><input type="date" value={estimatedDeliveryDate} onChange={(event) => setEstimatedDeliveryDate(event.target.value)} /></label>
              <label className="form-field"><span>Shipment note</span><input value={shipmentNote} onChange={(event) => setShipmentNote(event.target.value)} maxLength={1000} placeholder="Optional note for the wholesaler" /></label>
            </div>
            <div className="stock-ledger-note">Creating a shipment reserves the accepted quantities for this shipment. On-hand stock changes only when you mark it dispatched.</div>
            <div className="dialog-footer"><button className="button button-secondary" type="button" onClick={() => !savingShipment && setCreateOpen(false)}>Cancel</button><button className="button button-primary" type="submit" disabled={savingShipment || eligibleLoading || !selectedOrder || !hasShipmentQuantity}><Truck size={15} />{savingShipment ? "Preparing…" : "Prepare shipment"}</button></div>
          </form>}
        </section>
      </div>}

      {statusOpen && selectedShipment && <div className="dialog-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget && !savingStatus) setStatusOpen(false); }}>
        <section className="manufacturer-dialog shipment-dialog shipment-small-dialog" role="dialog" aria-modal="true" aria-labelledby="shipment-status-title">
          <div className="dialog-heading"><div><span className="eyebrow">SHIPMENT UPDATE</span><h2 id="shipment-status-title">Mark {statusLabel(nextStatus).toLowerCase()}</h2></div><button className="dialog-close" type="button" onClick={() => !savingStatus && setStatusOpen(false)} aria-label="Close"><X size={18} /></button></div>
          {error && <div className="form-alert manufacturer-alert" role="alert">{error}</div>}
          <form className="manufacturer-form" onSubmit={saveStatusUpdate}>
            <label className="form-field"><span>Current location (optional)</span><input value={statusLocation} onChange={(event) => setStatusLocation(event.target.value)} maxLength={200} placeholder="City, depot, or checkpoint" /></label>
            <label className="form-field"><span>Update note (optional)</span><textarea value={statusNote} onChange={(event) => setStatusNote(event.target.value)} rows={3} maxLength={1000} placeholder="Add a brief shipment update" /></label>
            <div className="dialog-footer"><button className="button button-secondary" type="button" onClick={() => !savingStatus && setStatusOpen(false)}>Cancel</button><button className="button button-primary" type="submit" disabled={savingStatus}><Check size={15} />{savingStatus ? "Saving…" : "Save update"}</button></div>
          </form>
        </section>
      </div>}

      {receiptOpen && selectedShipment && <div className="dialog-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget && !savingReceipt) setReceiptOpen(false); }}>
        <section className="manufacturer-dialog shipment-dialog" role="dialog" aria-modal="true" aria-labelledby="shipment-receipt-title">
          <div className="dialog-heading"><div><span className="eyebrow">WHOLESALE RECEIVING</span><h2 id="shipment-receipt-title">Record received quantities</h2></div><button className="dialog-close" type="button" onClick={() => !savingReceipt && setReceiptOpen(false)} aria-label="Close"><X size={18} /></button></div>
          <p className="dialog-intro">Choose the warehouse receiving this delivery, then enter the units that physically arrived. You can record a partial receipt and add the rest later.</p>
          {error && <div className="form-alert manufacturer-alert" role="alert">{error}</div>}
          {receiptWarehousesLoading ? <div className="manufacturer-empty">Loading your warehouses…</div> : receiptWarehouses.length === 0 ? <div className="manufacturer-empty-state compact-empty"><span className="empty-state-icon"><MapPin size={20} /></span><h3>Add a warehouse before receiving stock</h3><p>Shipment receipt needs a real storage location. You can still leave existing stock unassigned until you decide where it belongs.</p><Link className="button button-primary" to="/app/wholesale/warehouses" onClick={() => setReceiptOpen(false)}>Open warehouses</Link></div> : <form className="manufacturer-form" onSubmit={saveReceipt}>
            <label className="form-field"><span>Receiving warehouse</span><select value={receiptWarehouseId} onChange={(event) => setReceiptWarehouseId(event.target.value)} required>{receiptWarehouses.map((warehouse) => <option value={warehouse.id} key={warehouse.id}>{warehouse.name} · {warehouse.city}{warehouse.capacityUnits == null ? "" : " · " + warehouse.availableCapacityUnits.toLocaleString() + " units free"}</option>)}</select></label>
            <div className="shipment-prepare-lines">{selectedShipment.lines.map((line) => <div className="shipment-prepare-line" key={line.id}><span><strong>{line.productName}</strong><small>{line.sku} · {line.remainingReceiptQuantity} {line.unitOfMeasure} still expected</small></span><label><span>Received now</span><input type="number" min="0" max={line.remainingReceiptQuantity} step="1" value={receiptQuantities[line.id] ?? "0"} onChange={(event) => setReceiptQuantities((current) => ({ ...current, [line.id]: event.target.value }))} aria-label={"Received quantity for " + line.productName} /></label></div>)}</div>
            <label className="form-field"><span>Receiving location (optional)</span><span className="shipment-input-with-icon"><MapPin size={15} /><input value={receiptLocation} onChange={(event) => setReceiptLocation(event.target.value)} maxLength={200} placeholder="Receiving area or warehouse name" /></span></label>
            <label className="form-field"><span>Receipt note (optional)</span><textarea value={receiptNote} onChange={(event) => setReceiptNote(event.target.value)} rows={3} maxLength={1000} placeholder="Condition, shortage, or other details" /></label>
            <div className="stock-ledger-note">Confirmed quantities are added to this warehouse and included in your wholesale inventory total.</div>
            <div className="dialog-footer"><button className="button button-secondary" type="button" onClick={() => !savingReceipt && setReceiptOpen(false)}>Cancel</button><button className="button button-primary" type="submit" disabled={savingReceipt || !hasReceiptQuantity || !receiptWarehouseId}><Check size={15} />{savingReceipt ? "Recording…" : "Record receipt"}</button></div>
          </form>}
        </section>
      </div>}
    </div>
  );
}
