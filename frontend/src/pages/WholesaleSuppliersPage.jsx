import { useEffect, useMemo, useState } from "react";
import { ArrowLeft, ArrowUpRight, Boxes, Building2, ClipboardList, PackageSearch, Plus, Search, ShieldCheck, ShoppingCart, X } from "lucide-react";
import { useLocation, useNavigate } from "react-router-dom";
import { api } from "../lib/api.js";

export default function WholesaleSuppliersPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const [suppliers, setSuppliers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [selectedSupplierId, setSelectedSupplierId] = useState("");
  const [products, setProducts] = useState([]);
  const [catalogLoading, setCatalogLoading] = useState(false);
  const [search, setSearch] = useState("");
  const [quantities, setQuantities] = useState({});
  const [cart, setCart] = useState({});
  const [reviewOpen, setReviewOpen] = useState(false);
  const [note, setNote] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState(location.state?.connectionNotice || "");

  useEffect(() => {
    let active = true;
    api.wholesaleSuppliers()
      .then((result) => { if (active) setSuppliers(result.suppliers); })
      .catch((requestError) => { if (active) setError(requestError.message); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);

  const selectedSupplier = suppliers.find((supplier) => supplier.manufacturerOrganizationId === selectedSupplierId);
  const visibleProducts = useMemo(() => {
    const value = search.trim().toLowerCase();
    return products.filter((product) => !value || [product.name, product.sku, product.brandName]
      .some((field) => field.toLowerCase().includes(value)));
  }, [products, search]);
  const cartProducts = useMemo(() => Object.entries(cart).map(([productId, quantity]) => ({
    product: products.find((item) => item.id === productId),
    quantity,
  })).filter((item) => item.product), [cart, products]);
  const cartCount = Object.keys(cart).length;

  async function openSupplier(supplier) {
    setSelectedSupplierId(supplier.manufacturerOrganizationId);
    setProducts([]);
    setCart({});
    setQuantities({});
    setSearch("");
    setError("");
    setNotice("");
    setCatalogLoading(true);
    try {
      const result = await api.wholesaleSupplierCatalog(supplier.manufacturerOrganizationId);
      setProducts(result.products);
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setCatalogLoading(false);
    }
  }

  function returnToSuppliers() {
    setSelectedSupplierId("");
    setProducts([]);
    setCart({});
    setReviewOpen(false);
    setError("");
    setNotice("");
  }

  function addToOrder(product) {
    const quantity = Number(quantities[product.id] || 1);
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 1000000) {
      setError("Enter a whole number greater than zero for the requested quantity.");
      return;
    }
    setCart((current) => ({ ...current, [product.id]: quantity }));
    setError("");
      setNotice(product.orderableQuantity < quantity
      ? "Added. The requested quantity is higher than current available stock; the Manufacturer will review it."
      : "Product added to the purchase request.");
  }

  function updateCartQuantity(productId, value) {
    const quantity = Number(value);
    if (value === "" || !Number.isInteger(quantity) || quantity < 1) {
      setCart((current) => { const next = { ...current }; delete next[productId]; return next; });
      return;
    }
    setCart((current) => ({ ...current, [productId]: Math.min(quantity, 1000000) }));
  }

  async function submitPurchaseOrder(event) {
    event.preventDefault();
    if (!selectedSupplier || cartProducts.length === 0) return;
    setSubmitting(true);
    setError("");
    try {
      const result = await api.createWholesalePurchaseOrder({
        manufacturerOrganizationId: selectedSupplier.manufacturerOrganizationId,
        note,
        lines: cartProducts.map(({ product, quantity }) => ({ productId: product.id, quantity })),
      });
      setReviewOpen(false);
      navigate("/app/wholesale/purchase-orders", { state: { notice: "Purchase order " + result.order.poNumber + " submitted to " + selectedSupplier.manufacturerName + "." } });
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="wholesale-suppliers-page">
      <div className="dashboard-heading-row">
        <div>
          <div className="eyebrow">SUPPLIER NETWORK</div>
          <h1>{selectedSupplier ? selectedSupplier.manufacturerName : "Suppliers"}</h1>
          <p>{selectedSupplier ? "Browse this Manufacturer’s shared catalog and prepare a purchase request." : "View connected manufacturers and browse the product catalogs they share with you."}</p>
        </div>
        {selectedSupplier ? <button className="button button-secondary supplier-back-button" type="button" onClick={returnToSuppliers}><ArrowLeft size={15} /> All suppliers</button>
          : <button className="button button-secondary supplier-po-link" type="button" onClick={() => navigate("/app/wholesale/purchase-orders")}><ClipboardList size={15} /> Purchase orders</button>}
      </div>

      {error && <div className="form-alert manufacturer-alert" role="alert">{error}</div>}
      {notice && <div className="team-notice" role="status">{notice}</div>}

      {loading ? <div className="manufacturer-panel"><div className="manufacturer-empty">Loading connected suppliers…</div></div> : !selectedSupplier ? (
        suppliers.length === 0 ? <section className="manufacturer-panel"><div className="manufacturer-empty-state"><span className="empty-state-icon"><Building2 size={22} /></span><h3>No suppliers connected yet</h3><p>Ask a Manufacturer to create and share a supplier invitation link. Open it while signed in to this Wholesale workspace as an owner or manager.</p></div></section> : (
          <section className="supplier-card-grid">{suppliers.map((supplier) => <article className="supplier-card" key={supplier.id}>
            <span className="supplier-card-icon"><Building2 size={19} /></span><span className="supplier-card-badge"><span /> Connected</span>
            <h2>{supplier.manufacturerName}</h2><p>{supplier.productCount} active {supplier.productCount === 1 ? "product" : "products"} shared</p>
            <button className="button button-secondary" type="button" onClick={() => openSupplier(supplier)}><PackageSearch size={15} /> Browse catalog <ArrowUpRight size={14} /></button>
          </article>)}</section>
        )
      ) : (
        <>
          <section className="supplier-catalog-note"><span className="supplier-note-icon"><ShieldCheck size={17} /></span><p>Available quantity is on-hand stock minus quantities reserved for accepted orders. Submitting a request does not reserve stock; the Manufacturer reviews each order.</p></section>
          <section className="manufacturer-panel">
            <div className="manufacturer-panel-heading"><div><h2>Shared product catalog</h2><p>Product details shared by {selectedSupplier.manufacturerName}.</p></div><button className="button button-primary supplier-review-button" type="button" onClick={() => setReviewOpen(true)} disabled={cartCount === 0}><ShoppingCart size={15} /> Review request{cartCount ? " (" + cartCount + ")" : ""}</button></div>
            <div className="catalog-toolbar"><label className="catalog-search"><Search size={16} /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search by product, SKU, or brand" aria-label="Search supplier catalog" /></label><span className="catalog-result-count">{visibleProducts.length} {visibleProducts.length === 1 ? "product" : "products"}</span></div>
            {catalogLoading ? <div className="manufacturer-empty">Loading shared catalog…</div> : visibleProducts.length === 0 ? <div className="manufacturer-empty-state"><span className="empty-state-icon"><Boxes size={22} /></span><h3>{search ? "No matching products" : "No active products shared"}</h3><p>{search ? "Try another product name, SKU, or brand." : "This Manufacturer has not added active products to the shared catalog."}</p></div> : (
              <div className="manufacturer-table-wrap"><table className="manufacturer-table wholesale-catalog-table"><thead><tr><th>PRODUCT</th><th>SKU</th><th>PACK SIZE</th><th>AVAILABLE</th><th>REQUEST QUANTITY</th><th /></tr></thead><tbody>{visibleProducts.map((product) => <tr key={product.id}>
                <td><div className="catalog-product-cell"><span className="catalog-product-icon"><Boxes size={16} /></span><span><strong>{product.name}</strong><small>{product.brandName}</small></span></div></td>
                <td className="catalog-mono">{product.sku}</td><td>{product.packSize || "—"}</td><td><strong className="catalog-stock-value">{product.orderableQuantity.toLocaleString()} <small>{product.unitOfMeasure}</small></strong></td>
                <td><input className="supplier-quantity-input" type="number" min="1" step="1" max="1000000" value={quantities[product.id] ?? "1"} onChange={(event) => setQuantities((current) => ({ ...current, [product.id]: event.target.value }))} aria-label={"Requested quantity for " + product.name} /></td>
                <td><button className="button button-secondary stock-adjust-button" type="button" onClick={() => addToOrder(product)}><Plus size={14} />{cart[product.id] ? "Update" : "Add"}</button></td>
              </tr>)}</tbody></table></div>
            )}
          </section>
        </>
      )}

      {reviewOpen && <div className="dialog-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget && !submitting) setReviewOpen(false); }}>
        <section className="manufacturer-dialog supplier-order-dialog" role="dialog" aria-modal="true" aria-labelledby="supplier-order-title">
          <div className="dialog-heading"><div><span className="eyebrow">PURCHASE REQUEST</span><h2 id="supplier-order-title">Review order</h2></div><button className="dialog-close" type="button" onClick={() => !submitting && setReviewOpen(false)} aria-label="Close"><X size={18} /></button></div>
          <p className="dialog-intro">Submitting sends this request to {selectedSupplier?.manufacturerName} for review.</p>
          {error && <div className="form-alert manufacturer-alert" role="alert">{error}</div>}
          <form className="manufacturer-form" onSubmit={submitPurchaseOrder}>
            <div className="supplier-order-lines">{cartProducts.map(({ product, quantity }) => <div className="supplier-order-line" key={product.id}><span><strong>{product.name}</strong><small>{product.brandName} · {product.sku} · {product.orderableQuantity} {product.unitOfMeasure} available now</small></span><input type="number" min="1" max="1000000" step="1" value={quantity} onChange={(event) => updateCartQuantity(product.id, event.target.value)} aria-label={"Order quantity for " + product.name} /><button className="icon-action archive-action" type="button" aria-label={"Remove " + product.name} onClick={() => setCart((current) => { const next = { ...current }; delete next[product.id]; return next; })}><X size={15} /></button></div>)}</div>
            <label className="form-field"><span>Note to manufacturer <small>Optional</small></span><textarea value={note} onChange={(event) => setNote(event.target.value)} rows={3} maxLength={1000} placeholder="Add delivery or order notes" /></label>
            <div className="stock-ledger-note">The requested quantities are not reserved on submission. The Manufacturer will review availability in its Purchase orders page.</div>
            <div className="dialog-footer"><button className="button button-secondary" type="button" onClick={() => !submitting && setReviewOpen(false)}>Continue shopping</button><button className="button button-primary" type="submit" disabled={submitting || !cartProducts.length}><ClipboardList size={15} />{submitting ? "Submitting…" : "Submit purchase order"}</button></div>
          </form>
        </section>
      </div>}
    </div>
  );
}
