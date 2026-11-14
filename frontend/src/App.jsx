import { Navigate, Route, Routes, useLocation, useParams } from "react-router-dom";
import { useAuth } from "./auth/AuthProvider.jsx";
import LoginPage from "./pages/LoginPage.jsx";
import SignupPage from "./pages/SignupPage.jsx";
import DashboardPage from "./pages/DashboardPage.jsx";
import WorkspaceLayout from "./components/WorkspaceLayout.jsx";
import { routeForBusinessType } from "./lib/role-routing.js";
import { getConnectionInvitationReturnTo } from "./lib/auth-navigation.js";
import TeamPage from "./pages/TeamPage.jsx";
import InvitationPage from "./pages/InvitationPage.jsx";
import ManufacturerProductsPage from "./pages/ManufacturerProductsPage.jsx";
import ManufacturerStockPage from "./pages/ManufacturerStockPage.jsx";
import ManufacturerPartnersPage from "./pages/ManufacturerPartnersPage.jsx";
import SupplierConnectionPage from "./pages/SupplierConnectionPage.jsx";
import WholesaleSuppliersPage from "./pages/WholesaleSuppliersPage.jsx";
import PurchaseOrdersPage from "./pages/PurchaseOrdersPage.jsx";
import ShipmentsPage from "./pages/ShipmentsPage.jsx";
import WholesaleInventoryPage from "./pages/WholesaleInventoryPage.jsx";
import WarehousesPage from "./pages/WarehousesPage.jsx";
import WholesaleRetailerOrdersPage from "./pages/WholesaleRetailerOrdersPage.jsx";
import RetailerCatalogPage from "./pages/RetailerCatalogPage.jsx";
import RetailerOrdersPage from "./pages/RetailerOrdersPage.jsx";
import RetailerConnectionPage from "./pages/RetailerConnectionPage.jsx";

function PageLoader() {
  return (
    <main className="loading-screen" aria-label="Loading SUPPLYMIND">
      <span className="loading-mark" />
      <p>Opening your workspace</p>
    </main>
  );
}

function PublicEntry({ children }) {
  const { user, loading } = useAuth();
  const location = useLocation();
  if (loading) return <PageLoader />;
  if (user) return <Navigate to={getConnectionInvitationReturnTo(location.state?.returnTo) || routeForBusinessType(user.businessType)} replace />;
  return children;
}

function ProtectedWorkspace() {
  const { user, loading } = useAuth();
  const { businessType } = useParams();
  const location = useLocation();
  const section = location.pathname.split("/").at(-1);

  if (loading) return <PageLoader />;
  if (!user) return <Navigate to="/login" replace />;
  if (user.businessType.toLowerCase() !== businessType.toLowerCase()) {
    return <Navigate to={routeForBusinessType(user.businessType)} replace />;
  }
  const allowedSections = {
    MANUFACTURER: ["products", "stock", "partners", "purchase-orders", "shipments", "team"],
    WHOLESALE: ["suppliers", "purchase-orders", "warehouses", "shipments", "inventory", "retailer-orders", "team"],
    RETAILER: ["catalog", "orders", "team"],
  };
  if (section !== user.businessType.toLowerCase() && !allowedSections[user.businessType]?.includes(section)) {
    return <Navigate to={routeForBusinessType(user.businessType)} replace />;
  }
  const sectionRoles = {
    "manufacturer/partners": ["OWNER", "MANAGER"],
    "manufacturer/products": ["OWNER", "MANAGER", "INVENTORY"],
    "manufacturer/stock": ["OWNER", "MANAGER", "INVENTORY"],
    "wholesale/suppliers": ["OWNER", "MANAGER", "PROCUREMENT"],
    "wholesale/purchase-orders": ["OWNER", "MANAGER", "PROCUREMENT"],
    "manufacturer/shipments": ["OWNER", "MANAGER", "DISPATCH"],
    "wholesale/shipments": ["OWNER", "MANAGER", "PROCUREMENT", "WAREHOUSE", "SALES"],
    "wholesale/inventory": ["OWNER", "MANAGER", "PROCUREMENT", "WAREHOUSE", "SALES"],
    "wholesale/warehouses": ["OWNER", "MANAGER", "PROCUREMENT", "WAREHOUSE", "SALES"],
    "wholesale/retailer-orders": ["OWNER", "MANAGER", "WAREHOUSE", "SALES"],
    "retailer/catalog": ["OWNER", "BUYER", "STAFF"],
    "retailer/orders": ["OWNER", "BUYER", "STAFF"],
  };
  const permittedRoles = sectionRoles[businessType.toLowerCase() + "/" + section];
  if (permittedRoles && !permittedRoles.includes(user.jobRole)) {
    return <Navigate to={routeForBusinessType(user.businessType)} replace />;
  }

  return (
    <WorkspaceLayout>
      {section === "team" ? <TeamPage />
        : section === "products" ? <ManufacturerProductsPage />
          : section === "stock" ? <ManufacturerStockPage />
            : section === "partners" ? <ManufacturerPartnersPage />
              : section === "suppliers" ? <WholesaleSuppliersPage />
                : section === "purchase-orders" ? <PurchaseOrdersPage />
                  : section === "shipments" ? <ShipmentsPage />
                    : section === "inventory" && user.businessType === "WHOLESALE" ? <WholesaleInventoryPage />
                      : section === "warehouses" && user.businessType === "WHOLESALE" ? <WarehousesPage />
                        : section === "retailer-orders" && user.businessType === "WHOLESALE" ? <WholesaleRetailerOrdersPage />
                          : section === "catalog" && user.businessType === "RETAILER" ? <RetailerCatalogPage />
                            : section === "orders" && user.businessType === "RETAILER" ? <RetailerOrdersPage />
                  : <DashboardPage businessType={user.businessType} organization={user.organization} jobRole={user.jobRole} />}
    </WorkspaceLayout>
  );
}

export default function App() {
  return (
    <Routes>
      <Route
        path="/"
        element={
          <PublicEntry>
            <LoginPage />
          </PublicEntry>
        }
      />
      <Route
        path="/login"
        element={
          <PublicEntry>
            <LoginPage />
          </PublicEntry>
        }
      />
      <Route
        path="/signup"
        element={
          <PublicEntry>
            <SignupPage />
          </PublicEntry>
        }
      />
      <Route path="/supplier-invitations/:token" element={<SupplierConnectionPage />} />
      <Route path="/retailer-invitations/:token" element={<RetailerConnectionPage />} />
      <Route path="/app/:businessType" element={<ProtectedWorkspace />} />
      <Route path="/app/:businessType/:section" element={<ProtectedWorkspace />} />
      <Route path="/join/:token" element={<InvitationPage />} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
