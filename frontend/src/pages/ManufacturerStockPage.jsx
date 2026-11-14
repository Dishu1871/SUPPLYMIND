import { useCallback, useEffect, useMemo, useState } from "react";
import { ArrowDownLeft, ArrowUpRight, ClipboardClock, PackageCheck, Plus, Search, X } from "lucide-react";
import { useAuth } from "../auth/AuthProvider.jsx";
import { api } from "../lib/api.js";
import { useWorkspaceRealtimeRefresh } from "../hooks/useWorkspaceRealtimeRefresh.js";

function formatDate(value) {
  return new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(new Date(value));
}

export default function ManufacturerStockPage() {
  const { user } = useAuth();
  const canAdjust = ["OWNER", "MANAGER", "INVENTORY"].includes(user.jobRole);
  const [stock, setStock] = useState(null);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [dialogOpen, setDialogOpen] = useState(false);
  const [selectedProductId, setSelectedProductId] = useState("");
  const [movementType, setMovementType] = useState("INCREASE");
  const [quantity, setQuantity] = useState("1");
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const loadStock = useCallback(async () => {
    setError("");
    try {
      const result = await api.manufacturerStock();
      setStock(result);
      setSelectedProductId((current) => result.products.some((product) => product.id === current)
        ? current : result.products[0]?.id || "");
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { loadStock(); }, [loadStock]);

  useWorkspaceRealtimeRefresh(loadStock);

  const visibleProducts = useMemo(() => {
    if (!stock) return [];
    const value = search.trim().toLowerCase();
    return stock.products.filter((product) => !value || [product.name, product.sku, product.brandName]
      .some((field) => field.toLowerCase().includes(value)));
  }, [stock, search]);

  function openAdjustment(productId = "") {
    setSelectedProductId(productId || stock?.products[0]?.id || "");
    setMovementType("INCREASE");
    setQuantity("1");
    setReason("");
    setError("");
    setDialogOpen(true);
  }

  async function handleAdjustment(event) {
    event.preventDefault();
    setSaving(true);
    setError("");
    setNotice("");
    try {
      await api.adjustManufacturerStock(selectedProductId, {
        movementType,
        quantity: Number(quantity),
        reason,
      });
      setDialogOpen(false);
      setNotice("Stock updated and movement recorded.");
      await loadStock();
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setSaving(false);
    }
  }

  const productsWithStock = stock?.summary.productsWithStock || 0;
  const productsWithAvailableStock = stock?.summary.productsWithAvailableStock || 0;
  const activeProducts = stock?.summary.activeProductCount || 0;

  return (
    <div className="manufacturer-page">
      <div className="dashboard-heading-row">
        <div>
          <div className="eyebrow">INVENTORY</div>
          <h1>Stock</h1>
          <p>Record on-hand quantities and keep a clear history of each change.</p>
        </div>
        {canAdjust && <button className="button button-primary manufacturer-heading-button" type="button" onClick={() => openAdjustment()} disabled={!stock?.products.length}><Plus size={16} /> Adjust stock</button>}
      </div>

      {error && !dialogOpen && <div className="form-alert manufacturer-alert" role="alert">{error}</div>}
      {notice && <div className="team-notice" role="status">{notice}</div>}

      <section className="manufacturer-stat-grid manufacturer-stat-grid-3" aria-label="Stock summary">
        <article className="manufacturer-stat-card"><span className="manufacturer-stat-icon"><PackageCheck size={18} /></span><div><small>ACTIVE PRODUCTS</small><strong>{loading ? "—" : activeProducts}</strong></div></article>
        <article className="manufacturer-stat-card"><span className="manufacturer-stat-icon"><ClipboardClock size={18} /></span><div><small>PRODUCTS WITH STOCK</small><strong>{loading ? "—" : productsWithStock}</strong></div></article>
        <article className="manufacturer-stat-card"><span className="manufacturer-stat-icon"><PackageCheck size={18} /></span><div><small>WITH AVAILABLE STOCK</small><strong>{loading ? "—" : productsWithAvailableStock}</strong></div></article>
      </section>

      <section className="manufacturer-panel">
        <div className="manufacturer-panel-heading"><div><h2>On-hand stock</h2><p>Quantities use each product’s chosen stock unit.</p></div></div>
        <div className="catalog-toolbar">
          <label className="catalog-search"><Search size={16} /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search products, SKUs, or brands" aria-label="Search stock" /></label>
          <span className="catalog-result-count">{visibleProducts.length} {visibleProducts.length === 1 ? "product" : "products"}</span>
        </div>
        {loading ? <div className="manufacturer-empty">Loading stock records…</div> : visibleProducts.length === 0 ? (
          <div className="manufacturer-empty-state"><span className="empty-state-icon"><PackageCheck size={22} /></span><h3>{search ? "No matching products" : "Add products to begin"}</h3><p>{search ? "Try a different product name, SKU, or brand." : "Create products in Products & brands, then record their opening stock here."}</p></div>
        ) : (
          <div className="manufacturer-table-wrap">
            <table className="manufacturer-table stock-table">
              <thead><tr><th>PRODUCT</th><th>SKU</th><th>PACK SIZE</th><th>ON HAND</th><th>RESERVED</th><th>AVAILABLE</th>{canAdjust && <th aria-label="Actions" />}</tr></thead>
              <tbody>{visibleProducts.map((product) => (
                <tr key={product.id}>
                  <td><div className="catalog-product-cell"><span className="catalog-product-icon"><PackageCheck size={16} /></span><span><strong>{product.name}</strong><small>{product.brandName}</small></span></div></td>
                  <td className="catalog-mono">{product.sku}</td>
                  <td>{product.packSize || "—"}</td>
                  <td><strong className="catalog-stock-value">{product.onHandQuantity.toLocaleString()} <small>{product.unitOfMeasure}</small></strong></td>
                  <td><strong className="catalog-stock-value reserved-stock-value">{product.reservedQuantity.toLocaleString()} <small>{product.unitOfMeasure}</small></strong></td>
                  <td><strong className="catalog-stock-value available-stock-value">{product.availableQuantity.toLocaleString()} <small>{product.unitOfMeasure}</small></strong></td>
                  {canAdjust && <td><button className="button button-secondary stock-adjust-button" type="button" onClick={() => openAdjustment(product.id)}><Plus size={14} /> Adjust</button></td>}
                </tr>
              ))}</tbody>
            </table>
          </div>
        )}
      </section>

      <section className="manufacturer-panel stock-history-panel">
        <div className="manufacturer-panel-heading"><div><h2>Stock history</h2><p>Recent changes, with the recorded reason and person who made them.</p></div><span className="history-limit-note">Latest 100 movements</span></div>
        {loading ? <div className="manufacturer-empty">Loading stock history…</div> : !stock?.movements.length ? (
          <div className="manufacturer-empty-state compact-empty"><span className="empty-state-icon"><ClipboardClock size={21} /></span><h3>No stock changes recorded</h3><p>Each stock adjustment will appear here with its date, quantity, and reason.</p></div>
        ) : (
          <div className="manufacturer-table-wrap">
            <table className="manufacturer-table movement-table">
              <thead><tr><th>PRODUCT</th><th>CHANGE</th><th>BEFORE → AFTER</th><th>REASON</th><th>UPDATED BY</th><th>DATE</th></tr></thead>
              <tbody>{stock.movements.map((movement) => {
                const increase = movement.movementType === "INCREASE";
                return <tr key={movement.id}>
                  <td><div className="movement-product"><strong>{movement.productName}</strong><small>{movement.brandName} · {movement.sku}</small></div></td>
                  <td><span className={"movement-change" + (increase ? " increase" : " decrease")}>{increase ? <ArrowUpRight size={14} /> : <ArrowDownLeft size={14} />}{increase ? "+" : "−"}{movement.quantity.toLocaleString()} <small>{movement.unitOfMeasure}</small></span></td>
                  <td className="movement-balance">{movement.quantityBefore.toLocaleString()} <span>→</span> <strong>{movement.quantityAfter.toLocaleString()}</strong></td>
                  <td className="movement-reason">{movement.reason}</td>
                  <td>{movement.actorName}</td>
                  <td className="movement-date">{formatDate(movement.createdAt)}</td>
                </tr>;
              })}</tbody>
            </table>
          </div>
        )}
      </section>

      {dialogOpen && <div className="dialog-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget && !saving) setDialogOpen(false); }}>
        <section className="manufacturer-dialog stock-dialog" role="dialog" aria-modal="true" aria-labelledby="stock-dialog-title">
          <div className="dialog-heading"><div><span className="eyebrow">INVENTORY RECORD</span><h2 id="stock-dialog-title">Adjust stock</h2></div><button className="dialog-close" type="button" onClick={() => !saving && setDialogOpen(false)} aria-label="Close"><X size={18} /></button></div>
          <p className="dialog-intro">Every quantity change is saved with its reason and the signed-in team member.</p>
          {error && <div className="form-alert manufacturer-alert" role="alert">{error}</div>}
          <form className="manufacturer-form" onSubmit={handleAdjustment}>
            <label className="form-field"><span>Product</span><select value={selectedProductId} onChange={(event) => setSelectedProductId(event.target.value)} required>{stock.products.map((product) => <option value={product.id} key={product.id}>{product.brandName} · {product.name} ({product.availableQuantity} {product.unitOfMeasure} available)</option>)}</select></label>
            <fieldset className="movement-type-field"><legend>Change type</legend><div className="movement-type-options">
              <button type="button" className={"movement-type-option" + (movementType === "INCREASE" ? " selected" : "")} onClick={() => setMovementType("INCREASE")}><span className="type-option-icon increase"><ArrowUpRight size={16} /></span><span><strong>Add stock</strong><small>Received or counted in</small></span><span className="choice-radio" /></button>
              <button type="button" className={"movement-type-option" + (movementType === "DECREASE" ? " selected" : "")} onClick={() => setMovementType("DECREASE")}><span className="type-option-icon decrease"><ArrowDownLeft size={16} /></span><span><strong>Remove stock</strong><small>Damaged, lost, or correction</small></span><span className="choice-radio" /></button>
            </div></fieldset>
            <div className="manufacturer-form-grid stock-form-grid">
              <label className="form-field"><span>Quantity</span><input type="number" min="1" step="1" max="100000000" value={quantity} onChange={(event) => setQuantity(event.target.value)} required /></label>
              <label className="form-field"><span>Reason</span><input value={reason} onChange={(event) => setReason(event.target.value)} minLength={3} maxLength={300} required placeholder="e.g. Opening stock count" /></label>
            </div>
            <div className="stock-ledger-note">On-hand is recorded stock. Reserved stock is committed to accepted orders; available stock is on-hand minus reserved. A removal cannot reduce on-hand below the reserved quantity.</div>
            <div className="dialog-footer"><button className="button button-secondary" type="button" onClick={() => !saving && setDialogOpen(false)}>Cancel</button><button className="button button-primary" type="submit" disabled={saving || !stock.products.length}><CheckIcon /> {saving ? "Saving…" : "Save stock change"}</button></div>
          </form>
        </section>
      </div>}
    </div>
  );
}

function CheckIcon() {
  return <PackageCheck size={15} />;
}
