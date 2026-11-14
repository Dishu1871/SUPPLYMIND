import { useCallback, useEffect, useState } from "react";
import { MapPin, PackageCheck, Pencil, Plus, Warehouse } from "lucide-react";
import { useAuth } from "../auth/AuthProvider.jsx";
import { api } from "../lib/api.js";
import { useWorkspaceRealtimeRefresh } from "../hooks/useWorkspaceRealtimeRefresh.js";

const emptyForm = {
  name: "",
  addressLine1: "",
  addressLine2: "",
  city: "",
  state: "",
  postalCode: "",
  capacityUnits: "",
};

function toForm(warehouse) {
  return {
    name: warehouse.name,
    addressLine1: warehouse.addressLine1 || "",
    addressLine2: warehouse.addressLine2 || "",
    city: warehouse.city,
    state: warehouse.state || "",
    postalCode: warehouse.postalCode || "",
    capacityUnits: warehouse.capacityUnits == null ? "" : String(warehouse.capacityUnits),
  };
}

function addressFor(warehouse) {
  return [warehouse.addressLine1, warehouse.addressLine2, warehouse.city, warehouse.state, warehouse.postalCode]
    .filter(Boolean).join(", ");
}

export default function WarehousesPage() {
  const { user } = useAuth();
  const canManage = ["OWNER", "MANAGER", "WAREHOUSE"].includes(user.jobRole);
  const [warehouses, setWarehouses] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState(emptyForm);
  const [saving, setSaving] = useState(false);

  const loadWarehouses = useCallback(async () => {
    const result = await api.wholesaleWarehouses();
    setWarehouses(result.warehouses);
  }, []);

  useEffect(() => {
    let active = true;
    api.wholesaleWarehouses().then((result) => { if (active) setWarehouses(result.warehouses); })
      .catch((requestError) => { if (active) setError(requestError.message); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);

  useWorkspaceRealtimeRefresh(async () => {
    try {
      await loadWarehouses();
    } catch (requestError) {
      setError(requestError.message);
    }
  });

  function openCreate() {
    setEditing(null);
    setForm(emptyForm);
    setError("");
    setDialogOpen(true);
  }

  function openEdit(warehouse) {
    setEditing(warehouse);
    setForm(toForm(warehouse));
    setError("");
    setDialogOpen(true);
  }

  async function saveWarehouse(event) {
    event.preventDefault();
    setSaving(true);
    setError("");
    setNotice("");
    const payload = {
      ...form,
      capacityUnits: form.capacityUnits.trim() ? Number(form.capacityUnits) : null,
    };
    try {
      if (editing) await api.updateWholesaleWarehouse(editing.id, payload);
      else await api.createWholesaleWarehouse(payload);
      setDialogOpen(false);
      setNotice(editing ? "Warehouse details updated." : "Warehouse added to your workspace.");
      await loadWarehouses();
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setSaving(false);
    }
  }

  const activeWarehouses = warehouses.filter((warehouse) => warehouse.isActive).length;
  const capacityTracked = warehouses.filter((warehouse) => warehouse.capacityUnits != null).length;
  const assignedStockLines = warehouses.reduce((sum, warehouse) => sum + warehouse.stockProductCount, 0);

  return (
    <div className="manufacturer-page warehouse-page">
      <div className="dashboard-heading-row">
        <div>
          <div className="eyebrow">STORAGE LOCATIONS</div>
          <h1>Warehouses</h1>
          <p>Add your real storage locations and set a unit capacity if you track one.</p>
        </div>
        {canManage && <button className="button button-primary" type="button" onClick={openCreate}><Plus size={15} /> Add warehouse</button>}
      </div>

      {notice && <div className="team-notice" role="status">{notice}</div>}
      {error && !dialogOpen && <div className="form-alert manufacturer-alert" role="alert">{error}</div>}

      <section className="manufacturer-stat-grid manufacturer-stat-grid-3" aria-label="Warehouse summary">
        <article className="manufacturer-stat-card"><span className="manufacturer-stat-icon"><Warehouse size={18} /></span><div><small>ACTIVE LOCATIONS</small><strong>{loading ? "—" : activeWarehouses}</strong></div></article>
        <article className="manufacturer-stat-card"><span className="manufacturer-stat-icon"><PackageCheck size={18} /></span><div><small>ASSIGNED STOCK LINES</small><strong>{loading ? "—" : assignedStockLines}</strong></div></article>
        <article className="manufacturer-stat-card"><span className="manufacturer-stat-icon"><MapPin size={18} /></span><div><small>CAPACITY TRACKED</small><strong>{loading ? "—" : capacityTracked}</strong></div></article>
      </section>

      <section className="warehouse-card-grid" aria-label="Warehouse locations">
        {loading ? <div className="manufacturer-panel"><div className="manufacturer-empty">Loading warehouses…</div></div> : warehouses.length === 0 ? (
          <div className="manufacturer-panel warehouse-empty-panel"><div className="manufacturer-empty-state"><span className="empty-state-icon"><Warehouse size={22} /></span><h3>No warehouses added yet</h3><p>Your received quantities stay visible as unassigned stock until you add real warehouse locations and move stock there.</p>{canManage && <button className="button button-primary" type="button" onClick={openCreate}><Plus size={15} /> Add your first warehouse</button>}</div></div>
        ) : warehouses.map((warehouse) => <article className="manufacturer-panel warehouse-card" key={warehouse.id}>
          <div className="warehouse-card-top"><span className="warehouse-card-icon"><Warehouse size={19} /></span><span className={"warehouse-active-pill" + (!warehouse.isActive ? " inactive" : "")}>{warehouse.isActive ? "Active" : "Inactive"}</span></div>
          <div className="warehouse-card-title"><h2>{warehouse.name}</h2><p><MapPin size={13} />{addressFor(warehouse) || warehouse.city}</p></div>
          <div className="warehouse-capacity"><div><span>Assigned stock</span><strong>{warehouse.usedCapacityUnits.toLocaleString()} units</strong></div><div><span>Capacity</span><strong>{warehouse.capacityUnits == null ? "Not set" : warehouse.capacityUnits.toLocaleString() + " units"}</strong></div></div>
          {warehouse.capacityUnits != null && <div className="warehouse-capacity-track" aria-label={warehouse.usedCapacityUnits + " of " + warehouse.capacityUnits + " units used"}><span style={{ width: Math.min(100, warehouse.capacityUnits ? warehouse.usedCapacityUnits / warehouse.capacityUnits * 100 : 0) + "%" }} /></div>}
          <div className="warehouse-card-footer"><span>{warehouse.stockProductCount} {warehouse.stockProductCount === 1 ? "product" : "products"} stored</span>{canManage && <button className="text-action warehouse-edit-action" type="button" onClick={() => openEdit(warehouse)}><Pencil size={13} /> Edit</button>}</div>
        </article>)}
      </section>

      {dialogOpen && <div className="dialog-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget && !saving) setDialogOpen(false); }}>
        <section className="manufacturer-dialog warehouse-dialog" role="dialog" aria-modal="true" aria-labelledby="warehouse-dialog-title">
          <div className="dialog-heading"><div><span className="eyebrow">WAREHOUSE DETAILS</span><h2 id="warehouse-dialog-title">{editing ? "Edit warehouse" : "Add a warehouse"}</h2></div><button className="dialog-close" type="button" onClick={() => !saving && setDialogOpen(false)} aria-label="Close">×</button></div>
          <p className="dialog-intro">Enter the real location details. Capacity is measured as a simple count of stock units.</p>
          {error && <div className="form-alert manufacturer-alert" role="alert">{error}</div>}
          <form className="manufacturer-form" onSubmit={saveWarehouse}>
            <div className="manufacturer-form-grid">
              <label className="form-field"><span>Warehouse name</span><input value={form.name} onChange={(event) => setForm((current) => ({ ...current, name: event.target.value }))} minLength={2} maxLength={120} required placeholder="e.g. Central storage" /></label>
              <label className="form-field"><span>City</span><input value={form.city} onChange={(event) => setForm((current) => ({ ...current, city: event.target.value }))} minLength={2} maxLength={100} required /></label>
              <label className="form-field manufacturer-form-wide"><span>Address line 1 <small>Optional</small></span><input value={form.addressLine1} onChange={(event) => setForm((current) => ({ ...current, addressLine1: event.target.value }))} maxLength={200} /></label>
              <label className="form-field manufacturer-form-wide"><span>Address line 2 <small>Optional</small></span><input value={form.addressLine2} onChange={(event) => setForm((current) => ({ ...current, addressLine2: event.target.value }))} maxLength={200} /></label>
              <label className="form-field"><span>State / region <small>Optional</small></span><input value={form.state} onChange={(event) => setForm((current) => ({ ...current, state: event.target.value }))} maxLength={100} /></label>
              <label className="form-field"><span>Postal code <small>Optional</small></span><input value={form.postalCode} onChange={(event) => setForm((current) => ({ ...current, postalCode: event.target.value }))} maxLength={20} /></label>
              <label className="form-field manufacturer-form-wide"><span>Capacity in stock units <small>Optional</small></span><input type="number" min="1" max="100000000" step="1" value={form.capacityUnits} onChange={(event) => setForm((current) => ({ ...current, capacityUnits: event.target.value }))} placeholder="Leave blank if you do not track capacity" /></label>
            </div>
            {editing && editing.capacityUnits != null && <div className="stock-ledger-note">Current assigned stock: {editing.usedCapacityUnits.toLocaleString()} units. Capacity cannot be set below that amount.</div>}
            <div className="dialog-footer"><button className="button button-secondary" type="button" onClick={() => !saving && setDialogOpen(false)}>Cancel</button><button className="button button-primary" type="submit" disabled={saving}>{saving ? "Saving…" : editing ? "Save changes" : "Add warehouse"}</button></div>
          </form>
        </section>
      </div>}
    </div>
  );
}
