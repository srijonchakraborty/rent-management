import {
  Building2, ChartColumn, CreditCard, DoorOpen, FileText, HandCoins, History, Layers, LayoutDashboard, PieChart, ReceiptText, Settings, UserRound, Users, UsersRound, Wallet
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import type { Role } from "../../lib/rent/api";

const STAFF: Role[] = ["admin", "manager", "accountant", "viewer"];
const ALL: Role[] = [...STAFF, "owner", "tenant"];

/** Decides what is shown only. The server checks the role again on every call. */
export const navItems: { href: string; label: string; icon: LucideIcon; roles: Role[] }[] = [
  { href: "/", label: "Dashboard", icon: LayoutDashboard, roles: ALL },
  { href: "/properties", label: "Properties", icon: Building2, roles: [...STAFF, "owner"] },
  { href: "/floors", label: "Floors", icon: Layers, roles: STAFF },
  { href: "/units", label: "Units", icon: DoorOpen, roles: [...STAFF, "owner"] },
  { href: "/owners", label: "Owners", icon: Users, roles: STAFF },
  { href: "/ownership", label: "Ownership", icon: PieChart, roles: [...STAFF, "owner"] },
  { href: "/tenants", label: "Tenants", icon: UsersRound, roles: STAFF },
  { href: "/leases", label: "Leases", icon: FileText, roles: ALL },
  { href: "/invoices", label: "Invoices", icon: ReceiptText, roles: ALL },
  { href: "/payments", label: "Payments", icon: CreditCard, roles: ALL },
  { href: "/expenses", label: "Expenses", icon: Wallet, roles: [...STAFF, "owner"] },
  { href: "/settlements", label: "Settlements", icon: HandCoins, roles: ["admin", "accountant", "viewer", "owner"] },
  { href: "/reports", label: "Reports", icon: ChartColumn, roles: STAFF },
  { href: "/team", label: "Team", icon: UsersRound, roles: ["admin"] },
  { href: "/audit", label: "Audit history", icon: History, roles: ["admin"] },
  { href: "/settings", label: "Settings", icon: Settings, roles: ["admin"] },
  { href: "/profile", label: "Profile", icon: UserRound, roles: ALL }
];
