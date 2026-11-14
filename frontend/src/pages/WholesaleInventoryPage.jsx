import { useCallback, useEffect, useMemo, useState } from "react";
import { Boxes, ArrowRightLeft, PackageCheck, Search, Warehouse, X } from "lucide-react";
import { Link } from "react-router-dom";
import { useAuth } from "../auth/AuthProvider.jsx";
import { api } from "../lib/api.js";
import { useWorkspaceRealtimeRefresh } from "../hooks/useWorkspaceRealtimeRefresh.js";

function formatDate(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Date unavailable";
  return new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(date);
}

export default function WholesaleInventoryPage() {
  const { user } = useAuth();
  const canTransfer = ["OWNER", "MANAGER", "WAREHOUSE"].includes(user.jobRole);
  const [products, setProducts] = useState([]);
  const [movements, setMovements] = useState([]);
  const [warehouses, setWarehouses] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [search, setSearch] = useState("");
  const [locationFilter, setLocationFilter] = useState("ALL");
  const [transferRow, setTransferRow] = useState(null);
  const [destinationWarehouseId, setDestinationWarehouseId] = useState("");
  const [transferQuantity, setTransferQuantity] = useState("");
  const [transferNote, setTransferNote] = useState("");
  const [savingTransfer, setSavingTransfer] = useState(false);

  const loadData = useCallback(async () => {
    const [inventoryResult, warehouseResult, movementResult] = await Promise.all([api.wholesaleInventory(), api.wholesaleWarehouses(), api.wholesaleInventoryMovements()]);
    setProducts(inventoryResult.products);
    setWarehouses(warehouseResult.warehouses);
    setMovements(movementResult.movements);
  }, []);

  useEffect(() => {
    let active = true;
    Promise.all([api.wholesaleInventory(), api.wholesaleWarehouses(), api.wholesaleInventoryMovements()])
      .then(([inventoryResult, warehouseResult, movementResult]) => {
        if (!active) return;
        setProducts(inventoryResult.products);
        setWarehouses(warehouseResult.warehouses);
        setMovements(movementResult.movements);
      })
      .catch((requestError) => { if (active) setError(requestError.message); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);

  useWorkspaceRealtimeRefresh(async () => {
    try {
      await loadData();
    } catch (requestError) {
      setError(requestError.message);
    }
  });

  const filteredProducts = useMemo(() => {
    const value = search.trim().toLowerCase();
    return products.filter((product) => {
      const matchesLocation = locationFilter === "ALL"
        || (locationFilter === "UNASSIGNED" && !product.warehouseId)
        || product.warehouseId === locationFilter;
      const matchesSearch = !value || [product.productName, product.brandName, product.sku, product.manufacturerName, product.warehouseName, product.warehouseCity]
        .some((field) => String(field || "").toLowerCase().includes(value));
      return matchesLocation && matchesSearch;
    });
  }, [products, search, locationFilter]);

  const productCount = new Set(products.map((product) => product.manufacturerOrganizationId + ":" + product.productId)).size;
  const totalByProduct = new Map();
  for (const product of products) {
    const key = product.manufacturerOrganizationId + ":" + product.productId;
    totalByProduct.set(key, (totalByProduct.get(key) || 0) + Number(product.onHandQuantity));
  }
  const supplierCount = new Set(products.map((product) => product.manufacturerOrganizationId)).size;
  const assignedRowCount = products.filter((product) => product.warehouseId).length;
  const activeWarehouses = warehouses.filter((warehouse) => warehouse.isActive);

  function openTransfer(product) {
    const candidates = activeWarehouses.filter((warehouse) => warehouse.id !== product.warehouseId);
    setTransferRow(product);
    setDestinationWarehouseId(candidates[0]?.id || "");
    setTransferQuantity("");
    setTransferNote("");
    setError("");
  }

  async function transferStock(event) {
    event.preventDefault();
    if (!transferRow || !destinationWarehouseId) return;
    setSavingTransfer(true);
    setError("");
    setNotice("");
    try {
      const result = await api.transferWholesaleInventory({
        manufacturerOrganizationId: transferRow.manufacturerOrganizationId,
        productId: transferRow.productId,
        sourceWarehouseId: transferRow.warehouseId || null,
        destinationWarehouseId,
        quantity: Number(transferQuantity),
        note: transferNote,
      });
      setTransferRow(null);
      setNotice(result.transfer.quantity + " " + result.transfer.unitOfMeasure + " moved from " + result.transfer.source + " to " + result.transfer.destination + ".");
      await loadData();
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setSavingTransfer(false);
    }
  }

  return (
    <div className="manufacturer-page wholesale-inventory-page">
      <div className="dashboard-heading-row">
        <div>
          <div className="eyebrow">WHOLESALE STOCK</div>
          <h1>Inventory</h1>
          <p>See received quantities by storage location, and allocate unassigned stock to a warehouse.</p>
        </div>
        <Link className="button button-secondary" to="/app/wholesale/warehouses"><Warehouse size={15} /> Warehouses</Link>
      </div>

      {notice && <div className="team-notice" role="status">{notice}</div>}
      {error && !transferRow && <div className="form-alert manufacturer-alert" role="alert">{error}</div>}

      <section className="manufacturer-stat-grid manufacturer-stat-grid-3" aria-label="Wholesale inventory summary">
        <article className="manufacturer-stat-card"><span className="manufacturer-stat-icon"><Boxes size={18} /></span><div><small>PRODUCTS WITH STOCK</small><strong>{loading ? "—" : productCount}</strong></div></article>
        <article className="manufacturer-stat-card"><span className="manufacturer-stat-icon"><PackageCheck size={18} /></span><div><small>SUPPLIERS WITH STOCK</small><strong>{loading ? "—" : supplierCount}</strong></div></article>
        <article className="manufacturer-stat-card"><span className="manufacturer-stat-icon"><Warehouse size={18} /></span><div><small>ASSIGNED STOCK LINES</small><strong>{loading ? "—" : assignedRowCount}</strong></div></article>
      </section>

      <section className="manufacturer-panel">
        <div className="manufacturer-panel-heading"><div><h2>Stock by location</h2><p>Unassigned quantities stay in the general pool until moved into one of your warehouses.</p></div></div>
        <div className="catalog-toolbar inventory-toolbar">
          <label className="catalog-search"><Search size={16} /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search products, SKUs, suppliers, or locations" aria-label="Search wholesale inventory" /></label>
          <label className="inventory-location-filter"><span>Location</span><select value={locationFilter} onChange={(event) => setLocationFilter(event.target.value)} aria-label="Filter by stock location">
            <option value="ALL">All locations</option><option value="UNASSIGNED">Unassigned stock</option>
            {warehouses.map((warehouse) => <option value={warehouse.id} key={warehouse.id}>{warehouse.name}{warehouse.isActive ? "" : " (inactive)"}</option>)}
          </select></label>
          <span className="catalog-result-count">{filteredProducts.length} {filteredProducts.length === 1 ? "stock line" : "stock lines"}</span>
        </div>
        {loading ? <div className="manufacturer-empty">Loading wholesale inventory…</div> : filteredProducts.length === 0 ? (
          <div className="manufacturer-empty-state"><span className="empty-state-icon"><Boxes size={22} /></span><h3>{search || locationFilter !== "ALL" ? "No matching stock" : "No received stock yet"}</h3><p>{search || locationFilter !== "ALL" ? "Try another search or location." : "When you record an inbound shipment receipt, the confirmed quantities will appear here."}</p></div>
        ) : (
          <div className="manufacturer-table-wrap"><table className="manufacturer-table wholesale-inventory-table">
            <thead><tr><th>PRODUCT</th><th>SKU</th><th>SUPPLIER</th><th>LOCATION</th><th>ON HAND HERE</th><th>RESERVED</th><th>AVAILABLE HERE</th><th>TOTAL ON HAND</th><th>LAST UPDATED</th>{canTransfer && <th><span className="sr-only">Actions</span></th>}</tr></thead>
            <tbody>{filteredProducts.map((product) => <tr key={product.manufacturerOrganizationId + ":" + product.productId + ":" + (product.warehouseId || "unassigned")}>
              <td><div className="catalog-product-cell"><span className="catalog-product-icon"><PackageCheck size={16} /></span><span><strong>{product.productName}</strong><small>{product.brandName || "Manufacturer catalog"} · {product.packSize || "Pack size not set"}</small></span></div></td>
              <td className="catalog-mono">{product.sku}</td>
              <td>{product.manufacturerName}</td>
              <td><div className="inventory-location-cell"><strong>{product.warehouseName || "Unassigned stock"}</strong>{product.warehouseCity && <small>{product.warehouseCity}</small>}</div></td>
              <td><strong className="catalog-stock-value available-stock-value">{product.onHandQuantity.toLocaleString()} <small>{product.unitOfMeasure}</small></strong></td>
              <td><strong className="catalog-stock-value reserved-stock-value">{product.reservedQuantity.toLocaleString()} <small>{product.unitOfMeasure}</small></strong></td>
              <td><strong className="catalog-stock-value available-stock-value">{product.availableQuantity.toLocaleString()} <small>{product.unitOfMeasure}</small></strong></td>
              <td><strong className="catalog-stock-value">{totalByProduct.get(product.manufacturerOrganizationId + ":" + product.productId).toLocaleString()} <small>{product.unitOfMeasure}</small></strong></td>
              <td className="movement-date">{formatDate(product.updatedAt)}</td>
              {canTransfer && <td><button className="inventory-transfer-button" type="button" onClick={() => openTransfer(product)} disabled={!product.availableQuantity || !activeWarehouses.some((warehouse) => warehouse.id !== product.warehouseId)}><ArrowRightLeft size={14} /><span>Move</span></button></td>}
            </tr>)}</tbody>
          </table></div>
        )}
      </section>

      <section className="manufacturer-panel warehouse-movement-panel">
        <div className="manufacturer-panel-heading"><div><h2>Recent stock movements</h2><p>Receipts and location transfers recorded by your team.</p></div><span className="history-limit-note">Latest 100 entries</span></div>
        {loading ? <div className="manufacturer-empty">Loading movement history…</div> : movements.length === 0 ? <div className="manufacturer-empty">No warehouse receipts or stock transfers recorded yet.</div> : <div className="manufacturer-table-wrap"><table className="manufacturer-table movement-table">
          <thead><tr><th>DATE</th><th>PRODUCT</th><th>ACTIVITY</th><th>FROM</th><th>TO</th><th>QUANTITY</th><th>RECORDED BY</th></tr></thead>
          <tbody>{movements.map((movement) => <tr key={movement.id}>
            <td className="movement-date">{formatDate(movement.createdAt)}</td>
            <td><div className="movement-product"><strong>{movement.productName}</strong><small>{movement.sku} · {movement.manufacturerName}</small></div></td>
            <td><span className={"warehouse-movement-type " + movement.movementType.toLowerCase().replaceAll("_", "-")}>{movement.movementType === "RECEIPT" ? "Receipt" : movement.movementType === "TRANSFER_IN" ? "Transfer in" : movement.movementType === "TRANSFER_OUT" ? "Transfer out" : movement.movementType === "RETAILER_RESERVE" ? "Retailer order reserved" : "Retailer order dispatched"}</span></td>
            <td>{movement.fromLocation}</td><td>{movement.toLocation}</td>
            <td><strong className="catalog-stock-value">{movement.quantity.toLocaleString()} <small>{movement.unitOfMeasure}</small></strong></td>
            <td>{movement.actorName}</td>
          </tr>)}</tbody>
        </table></div>}
      </section>

      {transferRow && <div className="dialog-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget && !savingTransfer) setTransferRow(null); }}>
        <section className="manufacturer-dialog transfer-dialog" role="dialog" aria-modal="true" aria-labelledby="transfer-title">
          <div className="dialog-heading"><div><span className="eyebrow">STOCK ALLOCATION</span><h2 id="transfer-title">Move stock between locations</h2></div><button className="dialog-close" type="button" onClick={() => !savingTransfer && setTransferRow(null)} aria-label="Close"><X size={18} /></button></div>
          <p className="dialog-intro">{transferRow.productName} · {transferRow.manufacturerName}</p>
          {error && <div className="form-alert manufacturer-alert" role="alert">{error}</div>}
          {activeWarehouses.filter((warehouse) => warehouse.id !== transferRow.warehouseId).length === 0 ? <div className="manufacturer-empty-state compact-empty"><h3>No destination warehouse available</h3><p>Add an active warehouse before moving stock.</p><Link className="button button-primary" to="/app/wholesale/warehouses" onClick={() => setTransferRow(null)}>Open warehouses</Link></div> : <form className="manufacturer-form" onSubmit={transferStock}>
            <div className="transfer-route"><div><small>FROM</small><strong>{transferRow.warehouseName || "Unassigned stock"}</strong><span>{transferRow.availableQuantity.toLocaleString()} {transferRow.unitOfMeasure} available here</span></div><ArrowRightLeft size={17} /><div><small>TO</small><strong>{activeWarehouses.find((warehouse) => warehouse.id === destinationWarehouseId)?.name || "Select warehouse"}</strong></div></div>
            <label className="form-field"><span>Destination warehouse</span><select value={destinationWarehouseId} onChange={(event) => setDestinationWarehouseId(event.target.value)} required>{activeWarehouses.filter((warehouse) => warehouse.id !== transferRow.warehouseId).map((warehouse) => <option value={warehouse.id} key={warehouse.id}>{warehouse.name} · {warehouse.city}{warehouse.capacityUnits == null ? "" : " · " + warehouse.availableCapacityUnits.toLocaleString() + " units free"}</option>)}</select></label>
            <label className="form-field"><span>Quantity to move ({transferRow.unitOfMeasure})</span><input type="number" min="1" max={transferRow.availableQuantity} step="1" value={transferQuantity} onChange={(event) => setTransferQuantity(event.target.value)} required /></label>
            <label className="form-field"><span>Note <small>Optional</small></span><textarea value={transferNote} onChange={(event) => setTransferNote(event.target.value)} maxLength={1000} rows={3} placeholder="Reason or reference for this stock move" /></label>
            <div className="stock-ledger-note">This changes the location allocation and movement history. The wholesale total stays the same.</div>
            <div className="dialog-footer"><button className="button button-secondary" type="button" onClick={() => !savingTransfer && setTransferRow(null)}>Cancel</button><button className="button button-primary" type="submit" disabled={savingTransfer || !destinationWarehouseId || !transferQuantity || Number(transferQuantity) > transferRow.availableQuantity}><ArrowRightLeft size={15} />{savingTransfer ? "Moving…" : "Move stock"}</button></div>
          </form>}
        </section>
      </div>}
    </div>
  );
}
