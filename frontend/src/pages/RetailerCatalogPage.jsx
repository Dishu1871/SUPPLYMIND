import { useEffect, useMemo, useState } from "react";
import { Boxes, Building2, ClipboardList, PackageSearch, Plus, Search, ShoppingCart, X } from "lucide-react";
import { useLocation, useNavigate } from "react-router-dom";
import { useAuth } from "../auth/AuthProvider.jsx";
import { api } from "../lib/api.js";
import { useWorkspaceRealtimeRefresh } from "../hooks/useWorkspaceRealtimeRefresh.js";

export default function RetailerCatalogPage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const canOrder = ["OWNER", "BUYER"].includes(user.jobRole);
  const [wholesalers, setWholesalers] = useState([]);
  const [selectedWholesalerId, setSelectedWholesalerId] = useState("");
  const [products, setProducts] = useState([]);
  const [quantities, setQuantities] = useState({});
  const [cart, setCart] = useState({});
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [catalogLoading, setCatalogLoading] = useState(false);
  const [reviewOpen, setReviewOpen] = useState(false);
  const [recipientName, setRecipientName] = useState(user.fullName || "");
  const [addressLine1, setAddressLine1] = useState("");
  const [addressLine2, setAddressLine2] = useState("");
  const [city, setCity] = useState("");
  const [state, setState] = useState("");
  const [postalCode, setPostalCode] = useState("");
  const [phone, setPhone] = useState("");
  const [note, setNote] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    api.retailerWholesalers().then((result) => {
      if (!active) return;
      setWholesalers(result.wholesalers);
      if (result.wholesalers[0]) setSelectedWholesalerId(result.wholesalers[0].wholesaleOrganizationId);
    }).catch((requestError) => { if (active) setError(requestError.message); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!selectedWholesalerId) return undefined;
    let active = true;
    setCatalogLoading(true);
    setProducts([]);
    setCart({});
    setQuantities({});
    api.retailerWholesaleCatalog(selectedWholesalerId).then((result) => { if (active) setProducts(result.products); })
      .catch((requestError) => { if (active) setError(requestError.message); })
      .finally(() => { if (active) setCatalogLoading(false); });
    return () => { active = false; };
  }, [selectedWholesalerId]);

  useWorkspaceRealtimeRefresh(async () => {
    if (!selectedWholesalerId) return;
    try {
      const result = await api.retailerWholesaleCatalog(selectedWholesalerId);
      setProducts(result.products);
    } catch (requestError) {
      setError(requestError.message);
    }
  });

  const selectedWholesaler = wholesalers.find((item) => item.wholesaleOrganizationId === selectedWholesalerId);
  const visibleProducts = useMemo(() => {
    const value = search.trim().toLowerCase();
    return products.filter((product) => !value || [product.name, product.sku, product.brandName, product.manufacturerName]
      .some((field) => String(field || "").toLowerCase().includes(value)));
  }, [products, search]);
  const cartProducts = Object.entries(cart).map(([productId, quantity]) => ({ product: products.find((product) => product.id === productId), quantity })).filter((item) => item.product);

  function addToCart(product) {
    const quantity = Number(quantities[product.id] || 1);
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 1000000) {
      setError("Enter a whole number greater than zero for the requested quantity.");
      return;
    }
    setCart((current) => ({ ...current, [product.id]: quantity }));
    setError("");
  }

  function updateCart(productId, value) {
    const quantity = Number(value);
    if (value === "" || !Number.isInteger(quantity) || quantity < 1) {
      setCart((current) => { const next = { ...current }; delete next[productId]; return next; });
      return;
    }
    setCart((current) => ({ ...current, [productId]: Math.min(quantity, 1000000) }));
  }

  async function submitOrder(event) {
    event.preventDefault();
    if (!selectedWholesaler || !cartProducts.length) return;
    setSubmitting(true);
    setError("");
    try {
      const result = await api.createRetailerOrder({
        wholesaleOrganizationId: selectedWholesalerId,
        recipientName,
        deliveryAddressLine1: addressLine1,
        deliveryAddressLine2: addressLine2,
        deliveryCity: city,
        deliveryState: state,
        deliveryPostalCode: postalCode,
        deliveryPhone: phone,
        note,
        lines: cartProducts.map(({ product, quantity }) => ({ productId: product.id, quantity })),
      });
      setReviewOpen(false);
      navigate("/app/retailer/orders", { state: { notice: "Order " + result.order.orderNumber + " was sent to " + selectedWholesaler.wholesaleName + " for review." } });
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setSubmitting(false);
    }
  }

  function chooseWholesaler(event) {
    setSelectedWholesalerId(event.target.value);
    setError("");
    setSearch("");
  }

  return (
    <div className="wholesale-suppliers-page retailer-catalog-page">
      <div className="dashboard-heading-row"><div><div className="eyebrow">PRODUCTS</div><h1>{selectedWholesaler?.wholesaleName || "Browse products"}</h1><p>Browse available stock from a connected Wholesale business and send an order for its review.</p></div><button className="button button-secondary" type="button" onClick={() => navigate("/app/retailer/orders")}><ClipboardList size={15} /> My orders</button></div>
      {location.state?.connectionNotice && <div className="team-notice" role="status">{location.state.connectionNotice}</div>}
      {error && !reviewOpen && <div className="form-alert manufacturer-alert" role="alert">{error}</div>}
      {loading ? <section className="manufacturer-panel"><div className="manufacturer-empty">Loading connected wholesalers…</div></section> : wholesalers.length === 0 ? <section className="manufacturer-panel"><div className="manufacturer-empty-state"><span className="empty-state-icon"><Building2 size={22} /></span><h3>No wholesaler connected yet</h3><p>Ask your Wholesale business to create and share a connection link. Open it while signed in to this Retailer account.</p></div></section> : <>
        {wholesalers.length > 1 && <label className="form-field retailer-wholesaler-select"><span>Wholesale supplier</span><select value={selectedWholesalerId} onChange={chooseWholesaler}>{wholesalers.map((item) => <option key={item.id} value={item.wholesaleOrganizationId}>{item.wholesaleName}</option>)}</select></label>}
        <section className="retailer-catalog-note"><span className="supplier-note-icon"><PackageSearch size={17} /></span><p>Stock shown is current available quantity. Sending an order does not reserve stock; Wholesale will review quantities and confirm what can be supplied.</p></section>
        <section className="manufacturer-panel">
          <div className="manufacturer-panel-heading"><div><h2>Shared catalog</h2><p>Products currently held by {selectedWholesaler?.wholesaleName}.</p></div>{canOrder && <button className="button button-primary" type="button" onClick={() => setReviewOpen(true)} disabled={!cartProducts.length}><ShoppingCart size={15} /> Review order{cartProducts.length ? " (" + cartProducts.length + ")" : ""}</button>}</div>
          <div className="catalog-toolbar"><label className="catalog-search"><Search size={16} /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search product, SKU, brand, or manufacturer" aria-label="Search retailer catalog" /></label><span className="catalog-result-count">{visibleProducts.length} {visibleProducts.length === 1 ? "product" : "products"}</span></div>
          {catalogLoading ? <div className="manufacturer-empty">Loading product catalog…</div> : visibleProducts.length === 0 ? <div className="manufacturer-empty-state"><span className="empty-state-icon"><Boxes size={22} /></span><h3>{search ? "No matching products" : "No available products"}</h3><p>{search ? "Try another product name, SKU, brand, or manufacturer." : "This Wholesale business has no available warehouse stock to display right now."}</p></div> : <div className="manufacturer-table-wrap"><table className="manufacturer-table wholesale-catalog-table"><thead><tr><th>PRODUCT</th><th>SKU</th><th>MANUFACTURER</th><th>AVAILABLE</th>{canOrder && <th>ORDER QTY</th>}{canOrder && <th />}</tr></thead><tbody>{visibleProducts.map((product) => <tr key={product.id}>
            <td><div className="catalog-product-cell"><span className="catalog-product-icon"><Boxes size={16} /></span><span><strong>{product.name}</strong><small>{product.brandName || "Product"} · {product.packSize || "Pack size not set"}</small></span></div></td>
            <td className="catalog-mono">{product.sku}</td><td>{product.manufacturerName}</td><td><strong className="catalog-stock-value available-stock-value">{product.availableQuantity.toLocaleString()} <small>{product.unitOfMeasure}</small></strong></td>
            {canOrder && <td><input className="supplier-quantity-input" type="number" min="1" max="1000000" step="1" value={quantities[product.id] ?? "1"} onChange={(event) => setQuantities((current) => ({ ...current, [product.id]: event.target.value }))} aria-label={"Requested quantity for " + product.name} /></td>}
            {canOrder && <td><button className="button button-secondary stock-adjust-button" type="button" onClick={() => addToCart(product)}><Plus size={14} />{cart[product.id] ? "Update" : "Add"}</button></td>}
          </tr>)}</tbody></table></div>}
          {!canOrder && <p className="retailer-readonly-note">Your role can browse the catalog. Ask a workspace owner or buyer to place orders.</p>}
        </section>
      </>}

      {reviewOpen && <div className="dialog-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget && !submitting) setReviewOpen(false); }}><section className="manufacturer-dialog supplier-order-dialog retailer-order-dialog" role="dialog" aria-modal="true" aria-labelledby="retailer-order-title">
        <div className="dialog-heading"><div><span className="eyebrow">RETAILER ORDER</span><h2 id="retailer-order-title">Review and send order</h2></div><button className="dialog-close" type="button" onClick={() => !submitting && setReviewOpen(false)} aria-label="Close"><X size={18} /></button></div>
        <p className="dialog-intro">The order will be sent to {selectedWholesaler?.wholesaleName}. Wholesale reviews quantities before stock is reserved.</p>
        {error && <div className="form-alert manufacturer-alert" role="alert">{error}</div>}
        <form className="manufacturer-form" onSubmit={submitOrder}>
          <div className="supplier-order-lines">{cartProducts.map(({ product, quantity }) => <div className="supplier-order-line" key={product.id}><span><strong>{product.name}</strong><small>{product.sku} · {product.availableQuantity} {product.unitOfMeasure} currently available</small></span><input type="number" min="1" max="1000000" step="1" value={quantity} onChange={(event) => updateCart(product.id, event.target.value)} aria-label={"Order quantity for " + product.name} /><button className="icon-action archive-action" type="button" aria-label={"Remove " + product.name} onClick={() => setCart((current) => { const next = { ...current }; delete next[product.id]; return next; })}><X size={15} /></button></div>)}</div>
          <div className="manufacturer-form-grid">
            <label className="form-field"><span>Recipient name</span><input value={recipientName} onChange={(event) => setRecipientName(event.target.value)} minLength={2} maxLength={120} required /></label>
            <label className="form-field"><span>Delivery phone <small>Optional</small></span><input value={phone} onChange={(event) => setPhone(event.target.value)} maxLength={30} /></label>
            <label className="form-field manufacturer-form-wide"><span>Delivery address</span><input value={addressLine1} onChange={(event) => setAddressLine1(event.target.value)} minLength={2} maxLength={200} required placeholder="Address line 1" /></label>
            <label className="form-field manufacturer-form-wide"><span>Address line 2 <small>Optional</small></span><input value={addressLine2} onChange={(event) => setAddressLine2(event.target.value)} maxLength={200} /></label>
            <label className="form-field"><span>City</span><input value={city} onChange={(event) => setCity(event.target.value)} minLength={2} maxLength={100} required /></label>
            <label className="form-field"><span>State / region <small>Optional</small></span><input value={state} onChange={(event) => setState(event.target.value)} maxLength={100} /></label>
            <label className="form-field"><span>Postal code <small>Optional</small></span><input value={postalCode} onChange={(event) => setPostalCode(event.target.value)} maxLength={20} /></label>
            <label className="form-field manufacturer-form-wide"><span>Order note <small>Optional</small></span><textarea value={note} onChange={(event) => setNote(event.target.value)} rows={2} maxLength={1000} placeholder="Delivery or order instructions" /></label>
          </div>
          <div className="stock-ledger-note">Requested quantities are not reserved yet. The wholesaler will review your order and choose a warehouse before confirming available quantities.</div>
          <div className="dialog-footer"><button className="button button-secondary" type="button" onClick={() => !submitting && setReviewOpen(false)}>Continue shopping</button><button className="button button-primary" type="submit" disabled={submitting || !cartProducts.length}>{submitting ? "Sending…" : "Send order"}</button></div>
        </form>
      </section></div>}
    </div>
  );
}
