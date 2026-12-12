import { useEffect, useState } from "react";
import {
  Boxes, Check, ChevronDown, ChevronUp, ClipboardList, Factory, LayoutDashboard,
  LogOut, PackageSearch, Store, Truck, Users, Warehouse,
} from "lucide-react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { useAuth } from "../auth/AuthProvider.jsx";
import { api, WORKSPACE_DATA_CHANGED_EVENT } from "../lib/api.js";
import { BUSINESS_TYPE_DETAILS } from "../lib/role-routing.js";
import WorkspaceAssistant from "./WorkspaceAssistant.jsx";

const jobRoleLabels = {
  OWNER: "Owner",
  MANAGER: "Operations manager",
  INVENTORY: "Inventory staff",
  DISPATCH: "Dispatch staff",
  PROCUREMENT: "Procurement staff",
  WAREHOUSE: "Warehouse staff",
  SALES: "Retail order staff",
  BUYER: "Buyer",
  STAFF: "Retail staff",
};

const workspaceNavigation = {
  MANUFACTURER: [
    { label: "Overview", icon: LayoutDashboard, section: "overview" },
    { label: "Products & brands", icon: Boxes, section: "products", allowedRoles: ["OWNER", "MANAGER", "INVENTORY"] },
    { label: "Stock", icon: PackageSearch, section: "stock", allowedRoles: ["OWNER", "MANAGER", "INVENTORY"] },
    { label: "Wholesale partners", icon: Users, section: "partners", allowedRoles: ["OWNER", "MANAGER"] },
    { label: "Purchase orders", icon: ClipboardList, section: "purchase-orders" },
    { label: "Shipments", icon: Truck, section: "shipments", allowedRoles: ["OWNER", "MANAGER", "DISPATCH"] },
    { label: "Team & access", icon: Users, section: "team" },
  ],
  WHOLESALE: [
    { label: "Overview", icon: LayoutDashboard, section: "overview" },
    { label: "Suppliers", icon: Factory, section: "suppliers", allowedRoles: ["OWNER", "MANAGER", "PROCUREMENT"] },
    { label: "Purchase orders", icon: ClipboardList, section: "purchase-orders", allowedRoles: ["OWNER", "MANAGER", "PROCUREMENT"] },
    { label: "Warehouses", icon: Warehouse, section: "warehouses", allowedRoles: ["OWNER", "MANAGER", "PROCUREMENT", "WAREHOUSE", "SALES"] },
    { label: "Shipments", icon: Truck, section: "shipments", allowedRoles: ["OWNER", "MANAGER", "PROCUREMENT", "WAREHOUSE", "SALES"] },
    { label: "Inventory", icon: Boxes, section: "inventory", allowedRoles: ["OWNER", "MANAGER", "PROCUREMENT", "WAREHOUSE", "SALES"] },
    { label: "Retailer orders", icon: Store, section: "retailer-orders", allowedRoles: ["OWNER", "MANAGER", "WAREHOUSE", "SALES"] },
    { label: "Team & access", icon: Users, section: "team" },
  ],
  RETAILER: [
    { label: "Overview", icon: LayoutDashboard, section: "overview" },
    { label: "Browse products", icon: PackageSearch, section: "catalog" },
    { label: "My orders", icon: ClipboardList, section: "orders" },
    { label: "Team & access", icon: Users, section: "team" },
  ],
};

const setupTaskDetails = {
  MANUFACTURER: {
    product: { label: "Add your first product", to: "/app/manufacturer/products", roles: ["OWNER", "MANAGER", "INVENTORY"] },
    stock: { label: "Record available stock", to: "/app/manufacturer/stock", roles: ["OWNER", "MANAGER", "INVENTORY"] },
    wholesaler: { label: "Connect a wholesaler", to: "/app/manufacturer/partners", roles: ["OWNER", "MANAGER"] },
  },
  WHOLESALE: {
    manufacturer: { label: "Connect to a manufacturer", to: "/app/wholesale/suppliers", roles: ["OWNER", "MANAGER"] },
    warehouse: { label: "Set up a warehouse", to: "/app/wholesale/warehouses", roles: ["OWNER", "MANAGER", "WAREHOUSE"] },
    stock: { label: "Receive stock into a warehouse", to: "/app/wholesale/shipments", roles: ["OWNER", "MANAGER", "WAREHOUSE"] },
    retailer: { label: "Connect a retailer", to: "/app/wholesale/retailer-orders", roles: ["OWNER", "MANAGER", "SALES"] },
  },
  RETAILER: {
    wholesaler: { label: "Connect to a wholesaler", to: "/app/retailer/catalog", roles: ["OWNER", "BUYER"] },
    first_order: { label: "Place your first order", to: "/app/retailer/catalog", roles: ["OWNER", "BUYER"] },
  },
};

export default function WorkspaceLayout({ children }) {
  const { user, signOut, realtimeStatus } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const businessType = user.businessType;
  const details = BUSINESS_TYPE_DETAILS[businessType];
  const [workspaceSetup, setWorkspaceSetup] = useState(null);
  const [setupExpanded, setSetupExpanded] = useState(false);

  useEffect(() => {
    let active = true;
    async function loadWorkspaceSetup() {
      try {
        const result = await api.workspaceSetup();
        if (active) setWorkspaceSetup(result.setup);
      } catch {
        if (active) setWorkspaceSetup(null);
      }
    }

    loadWorkspaceSetup();
    window.addEventListener(WORKSPACE_DATA_CHANGED_EVENT, loadWorkspaceSetup);
    return () => {
      active = false;
      window.removeEventListener(WORKSPACE_DATA_CHANGED_EVENT, loadWorkspaceSetup);
    };
  }, [user.organization.id, location.pathname]);

  const setupTasks = (workspaceSetup?.steps || []).map((step) => ({
    ...setupTaskDetails[businessType]?.[step.key],
    key: step.key,
    completed: step.completed,
  })).filter((step) => step.label);
  const setupCompletedCount = setupTasks.filter((step) => step.completed).length;
  const setupComplete = setupTasks.length > 0 && setupCompletedCount === setupTasks.length;
  const setupProgress = setupTasks.length ? Math.round((setupCompletedCount / setupTasks.length) * 100) : 0;

  async function handleSignOut() {
    await signOut();
    navigate("/login", { replace: true });
  }

  return (
    <div className="workspace-shell">
      <aside className="workspace-sidebar">
        <div className="workspace-brand brand-lockup">
          <span className="brand-mark"><Boxes size={20} /></span>
          <span>SUPPLY<span className="brand-light">MIND</span></span>
        </div>
        <div className="workspace-identity">
          <span className="workspace-type-icon">
            {businessType === "MANUFACTURER" ? <Factory size={16} /> : businessType === "WHOLESALE" ? <Warehouse size={16} /> : <Store size={16} />}
          </span>
          <span className="workspace-identity-copy">
            <strong title={user.organization.name}>{user.organization.name}</strong>
            <small>{details.label}</small>
          </span>
        </div>
        <div className="side-label">WORKSPACE</div>
        <nav className="workspace-nav" aria-label="Workspace navigation">
          {workspaceNavigation[businessType].map(({ label, icon: Icon, section, allowedRoles }) => {
            if (allowedRoles && !allowedRoles.includes(user.jobRole)) return null;
            const available = section === "overview" || section === "team"
              || (businessType === "MANUFACTURER" && ["products", "stock", "partners", "purchase-orders", "shipments"].includes(section))
              || (businessType === "WHOLESALE" && ["suppliers", "purchase-orders", "warehouses", "shipments", "inventory", "retailer-orders"].includes(section))
              || (businessType === "RETAILER" && ["catalog", "orders"].includes(section));
            const basePath = "/app/" + businessType.toLowerCase();
            const path = section === "overview" ? basePath : basePath + "/" + section;
            const current = available && location.pathname === path;
            const className = "workspace-nav-item" + (current ? " active" : available ? "" : " disabled");
            const content = <><Icon size={17} strokeWidth={1.8} /><span>{label}</span>{!available && <small>Next</small>}</>;
            return available
              ? <Link className={className} key={label} to={path}>{content}</Link>
              : <div className={className} key={label} aria-disabled="true">{content}</div>;
          })}
        </nav>
        <div className="sidebar-bottom">
          {workspaceSetup && !setupComplete && setupTasks.length > 0 && <section className="sidebar-setup" aria-label="Workspace setup progress">
            <button className="sidebar-setup-toggle" type="button" onClick={() => setSetupExpanded((expanded) => !expanded)} aria-expanded={setupExpanded} aria-controls="sidebar-setup-steps">
              <span className="sidebar-setup-icon"><Check size={15} /></span>
              <span className="sidebar-setup-summary"><strong>Getting started</strong><small>{setupCompletedCount} of {setupTasks.length} complete</small></span>
              {setupExpanded ? <ChevronUp className="sidebar-setup-chevron" size={15} /> : <ChevronDown className="sidebar-setup-chevron" size={15} />}
            </button>
            <div className="sidebar-setup-progress" role="progressbar" aria-label="Setup progress" aria-valuemin="0" aria-valuemax={setupTasks.length} aria-valuenow={setupCompletedCount}>
              <span style={{ width: setupProgress + "%" }} />
            </div>
            <ol className="sidebar-setup-steps" id="sidebar-setup-steps" hidden={!setupExpanded}>
              {setupTasks.map((step) => {
                const canOpen = step.roles.includes(user.jobRole);
                const content = <><span className={"sidebar-setup-step-check" + (step.completed ? " complete" : "")}>{step.completed && <Check size={11} />}</span><span className="sidebar-setup-step-copy">{step.label}{!canOpen && <small>Ask an authorized teammate</small>}</span></>;
                return <li key={step.key}>
                  {canOpen ? <Link className="sidebar-setup-step" to={step.to}>{content}</Link> : <div className="sidebar-setup-step unavailable" aria-disabled="true">{content}</div>}
                </li>;
              })}
            </ol>
          </section>}
          <button className="signout-button" type="button" onClick={handleSignOut}>
            <LogOut size={17} /> Sign out
          </button>
        </div>
      </aside>

      <div className="workspace-main">
        <header className="workspace-topbar">
          <div className="workspace-topbar-leading">
            <div className="breadcrumb">Your workspace</div>
            <div className={"realtime-indicator realtime-indicator-" + realtimeStatus} role="status" aria-live="polite">
              <span />{realtimeStatus === "connected" ? "Live updates" : realtimeStatus === "reconnecting" ? "Reconnecting" : "Connecting"}
            </div>
          </div>
          <div className="account-menu">
            <div className="account-avatar">{user.fullName.slice(0, 1).toUpperCase()}</div>
            <div className="account-summary">
              <strong>{user.fullName}</strong>
              <span>{jobRoleLabels[user.jobRole] || user.jobRole}</span>
            </div>
          </div>
        </header>
        <main className="workspace-content">{children}</main>
      </div>
      <WorkspaceAssistant businessType={businessType} />
    </div>
  );
}
