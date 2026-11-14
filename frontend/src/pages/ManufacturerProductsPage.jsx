import { useCallback, useEffect, useMemo, useState } from "react";
import { Archive, Boxes, Check, Edit3, Plus, Search, Tag, X } from "lucide-react";
import { useAuth } from "../auth/AuthProvider.jsx";
import { api } from "../lib/api.js";

const emptyProduct = {
  brandId: "",
  sku: "",
  name: "",
  description: "",
  packSize: "",
  unitOfMeasure: "units",
  barcode: "",
};

export default function ManufacturerProductsPage() {
  const { user } = useAuth();
  const canManage = ["OWNER", "MANAGER"].includes(user.jobRole);
  const [products, setProducts] = useState([]);
  const [brands, setBrands] = useState([]);
  const [loading, setLoading] = useState(true);
  const [includeArchived, setIncludeArchived] = useState(false);
  const [search, setSearch] = useState("");
  const [productDialog, setProductDialog] = useState(false);
  const [brandDialog, setBrandDialog] = useState(false);
  const [returnToProduct, setReturnToProduct] = useState(false);
  const [editingProduct, setEditingProduct] = useState(null);
  const [form, setForm] = useState(emptyProduct);
  const [brandName, setBrandName] = useState("");
  const [editingBrandId, setEditingBrandId] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const loadCatalog = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const [productResult, brandResult] = await Promise.all([
        api.manufacturerProducts({ includeArchived }),
        api.manufacturerBrands(),
      ]);
      setProducts(productResult.products);
      setBrands(brandResult.brands);
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setLoading(false);
    }
  }, [includeArchived]);

  useEffect(() => { loadCatalog(); }, [loadCatalog]);

  const visibleProducts = useMemo(() => {
    const value = search.trim().toLowerCase();
    if (!value) return products;
    return products.filter((product) => [product.name, product.sku, product.brandName]
      .some((field) => field.toLowerCase().includes(value)));
  }, [products, search]);

  function openCreateProduct() {
    setEditingProduct(null);
    setForm({ ...emptyProduct, brandId: brands[0]?.id || "" });
    setError("");
    setNotice("");
    setProductDialog(true);
  }

  function openEditProduct(product) {
    setEditingProduct(product);
    setForm({
      brandId: product.brandId,
      sku: product.sku,
      name: product.name,
      description: product.description,
      packSize: product.packSize,
      unitOfMeasure: product.unitOfMeasure,
      barcode: product.barcode,
    });
    setError("");
    setNotice("");
    setProductDialog(true);
  }

  async function handleProductSave(event) {
    event.preventDefault();
    setSaving(true);
    setError("");
    setNotice("");
    try {
      const data = { ...form };
      if (editingProduct) {
        await api.updateManufacturerProduct(editingProduct.id, data);
        setNotice("Product details saved.");
      } else {
        await api.createManufacturerProduct(data);
        setNotice("Product added to your catalog. Its stock starts at zero; record the opening quantity in Stock.");
      }
      setProductDialog(false);
      await loadCatalog();
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setSaving(false);
    }
  }

  async function handleBrandSave(event) {
    event.preventDefault();
    setSaving(true);
    setError("");
    setNotice("");
    try {
      const isUpdatingBrand = Boolean(editingBrandId);
      const result = isUpdatingBrand
        ? await api.updateManufacturerBrand(editingBrandId, { name: brandName })
        : await api.createManufacturerBrand({ name: brandName });
      setBrandName("");
      setEditingBrandId("");
      setNotice(isUpdatingBrand ? "Brand name updated." : "Brand added to your workspace.");
      await loadCatalog();
      if (!isUpdatingBrand) {
        setBrandDialog(false);
        setForm((current) => ({ ...current, brandId: result.brand.id }));
        if (returnToProduct) {
          setProductDialog(true);
          setReturnToProduct(false);
        }
      }
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setSaving(false);
    }
  }

  async function handleProductStatus(product, isActive) {
    setError("");
    setNotice("");
    if (!isActive && !window.confirm("Archive this product? Its stock history will be kept.")) return;
    try {
      await api.setManufacturerProductStatus(product.id, isActive);
      setNotice(isActive ? "Product restored to the active catalog." : "Product archived. Its inventory and movement history are retained.");
      await loadCatalog();
    } catch (requestError) {
      setError(requestError.message);
    }
  }

  function closeDialogs() {
    if (saving) return;
    setProductDialog(false);
    setBrandDialog(false);
    setReturnToProduct(false);
    setEditingBrandId("");
    setBrandName("");
  }

  const activeProducts = products.filter((product) => product.isActive).length;

  return (
    <div className="manufacturer-page">
      <div className="dashboard-heading-row">
        <div>
          <div className="eyebrow">CATALOG</div>
          <h1>Products &amp; brands</h1>
          <p>Keep product details and manufacturer brands organized in one catalog.</p>
        </div>
        {canManage && <div className="manufacturer-heading-actions">
          <button className="button button-secondary" type="button" onClick={() => { setError(""); setNotice(""); setEditingBrandId(""); setBrandName(""); setReturnToProduct(false); setBrandDialog(true); }}><Tag size={15} /> Manage brands</button>
          <button className="button button-primary" type="button" onClick={openCreateProduct}><Plus size={16} /> Add product</button>
        </div>}
      </div>

      {error && <div className="form-alert manufacturer-alert" role="alert">{error}</div>}
      {notice && <div className="team-notice" role="status">{notice}</div>}

      <section className="manufacturer-stat-grid" aria-label="Catalog summary">
        <article className="manufacturer-stat-card"><span className="manufacturer-stat-icon"><Boxes size={18} /></span><div><small>ACTIVE PRODUCTS</small><strong>{activeProducts}</strong></div></article>
        <article className="manufacturer-stat-card"><span className="manufacturer-stat-icon"><Tag size={18} /></span><div><small>BRANDS</small><strong>{brands.length}</strong></div></article>
      </section>

      <section className="manufacturer-panel">
        <div className="manufacturer-panel-heading">
          <div><h2>Product catalog</h2><p>SKUs, pack details, and current recorded stock.</p></div>
          <label className="archive-toggle"><input type="checkbox" checked={includeArchived} onChange={(event) => setIncludeArchived(event.target.checked)} /> Show archived</label>
        </div>
        <div className="catalog-toolbar">
          <label className="catalog-search"><Search size={16} /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search products, SKUs, or brands" aria-label="Search products, SKUs, or brands" /></label>
          <span className="catalog-result-count">{visibleProducts.length} {visibleProducts.length === 1 ? "product" : "products"}</span>
        </div>
        {loading ? <div className="manufacturer-empty">Loading your catalog…</div> : visibleProducts.length === 0 ? (
          <div className="manufacturer-empty-state">
            <span className="empty-state-icon"><Boxes size={22} /></span>
            <h3>{search ? "No matching products" : includeArchived ? "No products in this view" : "Your catalog is ready"}</h3>
            <p>{search ? "Try a different product name, SKU, or brand." : "Add a brand and product to start recording your catalog."}</p>
            {!search && canManage && <button className="button button-primary" type="button" onClick={openCreateProduct}><Plus size={16} /> Add your first product</button>}
          </div>
        ) : (
          <div className="manufacturer-table-wrap">
            <table className="manufacturer-table">
              <thead><tr><th>PRODUCT</th><th>SKU</th><th>PACK SIZE</th><th>ON HAND</th><th>STATUS</th>{canManage && <th aria-label="Actions" />}</tr></thead>
              <tbody>{visibleProducts.map((product) => (
                <tr key={product.id}>
                  <td><div className="catalog-product-cell"><span className="catalog-product-icon"><Boxes size={16} /></span><span><strong>{product.name}</strong><small>{product.brandName}{product.barcode ? " · " + product.barcode : ""}</small></span></div></td>
                  <td className="catalog-mono">{product.sku}</td>
                  <td>{product.packSize || "—"}</td>
                  <td><strong className="catalog-stock-value">{product.onHandQuantity.toLocaleString()} <small>{product.unitOfMeasure}</small></strong></td>
                  <td><span className={"catalog-status" + (product.isActive ? " active" : " archived")}>{product.isActive ? "Active" : "Archived"}</span></td>
                  {canManage && <td><div className="catalog-row-actions">
                    {product.isActive && <button className="icon-action" type="button" aria-label={"Edit " + product.name} title="Edit product" onClick={() => openEditProduct(product)}><Edit3 size={15} /></button>}
                    {product.isActive
                      ? <button className="icon-action archive-action" type="button" aria-label={"Archive " + product.name} title="Archive product" onClick={() => handleProductStatus(product, false)}><Archive size={15} /></button>
                      : <button className="text-action" type="button" onClick={() => handleProductStatus(product, true)}>Restore</button>}
                  </div></td>}
                </tr>
              ))}</tbody>
            </table>
          </div>
        )}
      </section>

      {productDialog && <div className="dialog-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) closeDialogs(); }}>
        <section className="manufacturer-dialog" role="dialog" aria-modal="true" aria-labelledby="product-dialog-title">
          <div className="dialog-heading"><div><span className="eyebrow">PRODUCT DETAILS</span><h2 id="product-dialog-title">{editingProduct ? "Edit product" : "Add a product"}</h2></div><button className="dialog-close" type="button" onClick={closeDialogs} aria-label="Close"><X size={18} /></button></div>
          <p className="dialog-intro">Product information belongs to this manufacturer workspace.</p>
          {error && <div className="form-alert manufacturer-alert" role="alert">{error}</div>}
          {brands.length === 0 ? <div className="dialog-empty-brand"><p>Add a brand before creating a product.</p><button className="button button-primary" type="button" onClick={() => { setReturnToProduct(true); setProductDialog(false); setBrandDialog(true); }}><Plus size={15} /> Add a brand</button></div> : (
            <form className="manufacturer-form" onSubmit={handleProductSave}>
              <label className="form-field"><span>Brand</span><select value={form.brandId} onChange={(event) => setForm({ ...form, brandId: event.target.value })} required><option value="" disabled>Select a brand</option>{brands.map((brand) => <option value={brand.id} key={brand.id}>{brand.name}</option>)}</select></label>
              <div className="manufacturer-form-grid">
                <label className="form-field"><span>Product name</span><input value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} maxLength={160} required placeholder="e.g. Herbal toothpaste" /></label>
                <label className="form-field"><span>SKU</span><input value={form.sku} onChange={(event) => setForm({ ...form, sku: event.target.value })} maxLength={64} required placeholder="e.g. DAB-RED-TOOTH-100G" /><small>Use the manufacturer’s SKU if it has one; otherwise create a unique code for this product and pack.</small></label>
                <label className="form-field"><span>Pack size</span><input value={form.packSize} onChange={(event) => setForm({ ...form, packSize: event.target.value })} maxLength={80} placeholder="e.g. 100 g" /></label>
                <label className="form-field"><span>Stock counted in</span><input value={form.unitOfMeasure} onChange={(event) => setForm({ ...form, unitOfMeasure: event.target.value })} maxLength={24} required disabled={Boolean(editingProduct)} placeholder="e.g. pieces, boxes, tubes" /><small>{editingProduct ? "This unit stays fixed after creation." : "Enter a unit label, not a number. Set the quantity on the Stock page after saving."}</small></label>
                <label className="form-field manufacturer-form-wide"><span>Barcode <small>Optional</small></span><input value={form.barcode} onChange={(event) => setForm({ ...form, barcode: event.target.value })} maxLength={80} placeholder="Enter barcode if available" /></label>
                <label className="form-field manufacturer-form-wide"><span>Description <small>Optional</small></span><textarea value={form.description} onChange={(event) => setForm({ ...form, description: event.target.value })} maxLength={1000} rows={3} placeholder="Notes about this product" /></label>
              </div>
              <div className="dialog-footer"><button className="button button-secondary" type="button" onClick={closeDialogs}>Cancel</button><button className="button button-primary" type="submit" disabled={saving}><Check size={15} /> {saving ? "Saving…" : editingProduct ? "Save changes" : "Add product"}</button></div>
            </form>
          )}
        </section>
      </div>}

      {brandDialog && <div className="dialog-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) closeDialogs(); }}>
        <section className="manufacturer-dialog brand-dialog" role="dialog" aria-modal="true" aria-labelledby="brand-dialog-title">
          <div className="dialog-heading"><div><span className="eyebrow">CATALOG ORGANIZATION</span><h2 id="brand-dialog-title">Manage brands</h2></div><button className="dialog-close" type="button" onClick={closeDialogs} aria-label="Close"><X size={18} /></button></div>
          <p className="dialog-intro">Create the brands used by products in this workspace.</p>
          {error && <div className="form-alert manufacturer-alert" role="alert">{error}</div>}
          {notice && <div className="team-notice brand-dialog-notice" role="status">{notice}</div>}
          {canManage && <form className="brand-create-form" onSubmit={handleBrandSave}><label className="form-field"><span>{editingBrandId ? "Edit brand name" : "Brand name"}</span><input value={brandName} onChange={(event) => setBrandName(event.target.value)} minLength={2} maxLength={100} required placeholder="Enter a brand name" /></label><button className="button button-primary" type="submit" disabled={saving}>{editingBrandId ? <Check size={15} /> : <Plus size={15} />} {saving ? "Saving…" : editingBrandId ? "Save name" : "Add brand"}</button>{editingBrandId && <button className="brand-edit-cancel" type="button" onClick={() => { setEditingBrandId(""); setBrandName(""); }}>Cancel edit</button>}</form>}
          <div className="brand-list-title">Brands <span className="member-count">{brands.length}</span></div>
          {brands.length === 0 ? <div className="manufacturer-empty">No brands have been added yet.</div> : <div className="brand-list">{brands.map((brand) => <div className="brand-list-row" key={brand.id}><span className="brand-list-icon"><Tag size={15} /></span><strong>{brand.name}</strong><span>{brand.productCount} {brand.productCount === 1 ? "product" : "products"}</span>{canManage && <button className="text-action" type="button" onClick={() => { setEditingBrandId(brand.id); setBrandName(brand.name); setError(""); setNotice(""); }}>Edit</button>}</div>)}</div>}
        </section>
      </div>}
    </div>
  );
}
