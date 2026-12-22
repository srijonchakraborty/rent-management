import { useEffect, useState } from "react";
import { AppShell } from "../layout/AppShell";
import { RedirectIfAuthenticated, RequireAuth } from "./guards";
import { CallbackPage } from "../../features/auth/CallbackPage";
import { ErrorPage } from "../../features/auth/ErrorPage";
import { LoginPage } from "../../features/auth/LoginPage";
import { NotFoundPage } from "../../features/auth/NotFoundPage";
import { ProfilePage } from "../../features/profile/ProfilePage";
import { DashboardPage, ReportsPage, SettingsPage, SettlementsPage } from "../../features/rent/overviewPages";
import {
  AuditPage, ExpensesPage, FloorsPage, InvoicesPage, LeasesPage, OwnershipPage, OwnersPage, PaymentsPage, PropertiesPage, TeamPage, TenantsPage, UnitsPage
} from "../../features/rent/recordPages";
import { OrgProvider } from "../providers/OrgProvider";

const protectedRoutes = {
  "/": DashboardPage,
  "/properties": PropertiesPage,
  "/floors": FloorsPage,
  "/units": UnitsPage,
  "/owners": OwnersPage,
  "/ownership": OwnershipPage,
  "/tenants": TenantsPage,
  "/leases": LeasesPage,
  "/invoices": InvoicesPage,
  "/payments": PaymentsPage,
  "/expenses": ExpensesPage,
  "/settlements": SettlementsPage,
  "/reports": ReportsPage,
  "/team": TeamPage,
  "/audit": AuditPage,
  "/settings": SettingsPage,
  "/profile": ProfilePage,
  "/error": ErrorPage
};

export function AppRouter() {
  const [path, setPath] = useState(() => window.location.pathname);
  const [search, setSearch] = useState(() => window.location.search);

  useEffect(() => {
    const onPopState = () => {
      setPath(window.location.pathname);
      setSearch(window.location.search);
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  function navigate(nextPath: string) {
    const [nextPathname = "/", queryString = ""] = nextPath.split("?");
    window.history.pushState({}, "", nextPath);
    setPath(nextPathname);
    setSearch(queryString ? `?${queryString}` : "");
  }

  if (path === "/login/callback") {
    return <CallbackPage onNavigate={navigate} />;
  }

  if (path === "/login") {
    const returnTo = new URLSearchParams(search).get("returnTo") || undefined;
    return (
      <RedirectIfAuthenticated onNavigate={navigate}>
        <LoginPage returnTo={returnTo} />
      </RedirectIfAuthenticated>
    );
  }

  const Page = protectedRoutes[path as keyof typeof protectedRoutes];
  if (!Page) {
    return <NotFoundPage onNavigate={navigate} />;
  }

  return (
    <RequireAuth currentPath={path} onNavigate={navigate}>
      <OrgProvider>
        <AppShell activePath={path} onNavigate={navigate}>
          <Page key={path} />
        </AppShell>
      </OrgProvider>
    </RequireAuth>
  );
}
