import { lazy, Suspense, type ReactElement } from "react";
import { Navigate, Route, Routes } from "react-router-dom";
import { RouterLinks, ScrollToHash } from "./components/RouterLinks";
import SiteLayout from "./components/SiteLayout";
import { useAuth } from "./lib/auth";
import type { Role } from "./lib/types";
import PortalLayout from "./pages/portal/PortalLayout";
import Home from "./pages/site/Home";
import NotFound from "./pages/site/NotFound";
import Owners from "./pages/site/Owners";
import Rentals from "./pages/site/Rentals";
import Tenants from "./pages/site/Tenants";

const OwnerOverview = lazy(() => import("./pages/portal/owner/OwnerOverview"));
const OwnerWorkOrders = lazy(() => import("./pages/portal/owner/OwnerWorkOrders"));
const Statements = lazy(() => import("./pages/portal/owner/Statements"));
const TaxSummary = lazy(() => import("./pages/portal/owner/TaxSummary"));
const StaffToday = lazy(() => import("./pages/portal/staff/StaffToday"));
const TenantHome = lazy(() => import("./pages/portal/tenant/TenantHome"));
const TenantMaintenance = lazy(() => import("./pages/portal/tenant/TenantMaintenance"));
const TenantDocuments = lazy(() => import("./pages/portal/tenant/TenantDocuments"));
const TenantMoveOut = lazy(() => import("./pages/portal/tenant/TenantMoveOut"));
const OwnerDocuments = lazy(() => import("./pages/portal/owner/OwnerDocuments"));
const staffDocs = () => import("./pages/portal/staff/StaffDocuments");
const StaffDocuments = lazy(() => staffDocs().then((m) => ({ default: m.StaffDocuments })));
const StaffMoveOuts = lazy(() => staffDocs().then((m) => ({ default: m.StaffMoveOuts })));
const StaffUnit = lazy(() => import("./pages/portal/staff/StaffUnit"));
const StaffOwner = lazy(() => import("./pages/portal/staff/StaffOwner"));
const StaffTenant = lazy(() => import("./pages/portal/staff/StaffTenant"));
const StaffProperty = lazy(() => import("./pages/portal/staff/StaffProperty"));
const StaffTrustBooks = lazy(() => import("./pages/portal/staff/StaffTrustBooks"));
const StaffSettings = lazy(() => import("./pages/portal/staff/StaffSettings"));
const StaffVendors = lazy(() => import("./pages/portal/staff/StaffVendors"));
const OwnerVendors = lazy(() => import("./pages/portal/owner/OwnerVendors"));
const OwnerAlertsPage = lazy(() => import("./pages/portal/owner/OwnerAlerts"));
const StaffAlerts = lazy(() => import("./pages/portal/staff/StaffAlerts"));
const Messages = lazy(() => import("./pages/portal/Messages"));
const StaffCalendar = lazy(() => import("./pages/portal/staff/StaffCalendar"));
const StaffTrust = lazy(() => import("./pages/portal/staff/StaffTrust"));
const SampleReports = lazy(() => import("./pages/site/SampleReports"));
const About = lazy(() => import("./pages/site/About"));
const Contact = lazy(() => import("./pages/site/Contact"));
const staff = () => import("./pages/portal/staff/StaffRecords");
const StaffAccounts = lazy(() => import("./pages/portal/staff/StaffAccounts"));
const OwnerProperties = lazy(() => import("./pages/portal/owner/OwnerProperties"));
const Staff1099 = lazy(() => import("./pages/portal/staff/Staff1099"));
const InspectionPage = lazy(() => import("./pages/portal/InspectionPage"));
const OwnerProperty = lazy(() => import("./pages/portal/owner/OwnerProperty"));
const StaffLeads = lazy(() => staff().then((m) => ({ default: m.StaffLeads })));
const StaffLeases = lazy(() => import("./pages/portal/staff/StaffLeases"));
const StaffLease = lazy(() => import("./pages/portal/staff/StaffLease"));
const StaffOwners = lazy(() => staff().then((m) => ({ default: m.StaffOwners })));
const StaffProperties = lazy(() => staff().then((m) => ({ default: m.StaffProperties })));
const StaffTenants = lazy(() => staff().then((m) => ({ default: m.StaffTenants })));
const StaffTransactions = lazy(() => staff().then((m) => ({ default: m.StaffTransactions })));
const StaffUnits = lazy(() => staff().then((m) => ({ default: m.StaffUnits })));
const StaffWorkOrders = lazy(() => staff().then((m) => ({ default: m.StaffWorkOrders })));

// One URL, different screen per role; anything a role can't use goes back to /portal.
function ByRole(props: Partial<Record<Role, ReactElement>>) {
  const { profile } = useAuth();
  const el = profile?.role ? props[profile.role] : undefined;
  return el ?? <Navigate to="/portal" replace />;
}

export default function App() {
  return (
    <RouterLinks>
      <ScrollToHash />
      <Suspense fallback={<p style={{ padding: 24 }}>Loading…</p>}>
      <Routes>
        <Route element={<SiteLayout />}>
          <Route index element={<Home />} />
          <Route path="owners" element={<Owners />} />
          <Route path="tenants" element={<Tenants />} />
          <Route path="rentals" element={<Rentals />} />
          <Route path="sample-reports" element={<SampleReports />} />
          <Route path="about" element={<About />} />
          <Route path="contact" element={<Contact />} />
          <Route path="*" element={<NotFound />} />
        </Route>
        <Route path="portal" element={<PortalLayout />}>
          <Route index element={<ByRole owner={<OwnerOverview />} tenant={<TenantHome />} staff={<StaffToday />} />} />
          <Route path="statements" element={<ByRole owner={<Statements />} staff={<Statements />} />} />
          <Route path="tax" element={<ByRole owner={<TaxSummary />} staff={<TaxSummary />} />} />
          <Route path="work-orders" element={<ByRole owner={<OwnerWorkOrders />} staff={<StaffWorkOrders />} />} />
          <Route path="maintenance" element={<ByRole tenant={<TenantMaintenance />} />} />
          <Route path="documents" element={<ByRole tenant={<TenantDocuments />} owner={<OwnerDocuments />} staff={<StaffDocuments />} />} />
          <Route path="move-out" element={<ByRole tenant={<TenantMoveOut />} />} />
          <Route path="move-outs" element={<ByRole staff={<StaffMoveOuts />} />} />
          <Route path="requests" element={<ByRole staff={<StaffLeads />} />} />
          <Route path="transactions" element={<ByRole staff={<StaffTransactions />} />} />
          <Route path="trust" element={<ByRole staff={<StaffTrust />} />} />
          <Route path="trust-books" element={<ByRole staff={<StaffTrustBooks />} />} />
          <Route path="settings" element={<ByRole staff={<StaffSettings />} />} />
          <Route path="messages" element={<Messages />} />
          <Route path="tax-1099" element={<ByRole staff={<Staff1099 />} />} />
          <Route path="inspections/:id" element={<ByRole staff={<InspectionPage />} owner={<InspectionPage />} />} />
          <Route path="calendar" element={<ByRole staff={<StaffCalendar />} />} />
          <Route path="alerts" element={<ByRole owner={<OwnerAlertsPage />} staff={<StaffAlerts />} />} />
          <Route path="vendors" element={<ByRole owner={<OwnerVendors />} staff={<StaffVendors />} />} />
          <Route path="leases" element={<ByRole staff={<StaffLeases />} />} />
          <Route path="leases/:id" element={<ByRole staff={<StaffLease />} />} />
          <Route path="units" element={<ByRole staff={<StaffUnits />} />} />
          <Route path="units/:id" element={<ByRole staff={<StaffUnit />} />} />
          <Route path="properties" element={<ByRole owner={<OwnerProperties />} staff={<StaffProperties />} />} />
          <Route path="properties/:id" element={<ByRole owner={<OwnerProperty />} staff={<StaffProperty />} />} />
          <Route path="owners" element={<ByRole staff={<StaffOwners />} />} />
          <Route path="owners/:id" element={<ByRole staff={<StaffOwner />} />} />
          <Route path="tenants" element={<ByRole staff={<StaffTenants />} />} />
          <Route path="tenants/:id" element={<ByRole staff={<StaffTenant />} />} />
          <Route path="accounts" element={<ByRole staff={<StaffAccounts />} />} />
          <Route path="*" element={<Navigate to="/portal" replace />} />
        </Route>
      </Routes>
      </Suspense>
    </RouterLinks>
  );
}
