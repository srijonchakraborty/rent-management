import { useState } from "react";
import { useOrg } from "../../app/providers/OrgProvider";
import { useTx } from "../../lib/i18n/bn";
import { useOptions } from "../../lib/rent/api";
import type { Role, Row } from "../../lib/rent/api";
import { PrintDocument } from "../../shared/rent/PrintDocument";
import { RecordList } from "../../shared/rent/RecordList";
import type { Field } from "../../shared/rent/RecordForm";
import { Alert } from "../../shared/ui/Alert";

const ADMIN: Role[] = ["admin"];
const MANAGE: Role[] = ["admin", "manager"];
const FINANCE: Role[] = ["admin", "accountant"];
const OFFICE: Role[] = ["admin", "manager", "accountant"];
const CHARGES = ["rent", "electricity", "water", "gas", "service", "late_fee", "other"];
const reason: Field = { name: "reason", label: "Reason", required: true };

const useIs = (roles: Role[]) => roles.includes(useOrg().org.role);
const useProperties = (enabled = true) => useOptions("properties", (p) => p.name, enabled);
const useUnits = (enabled = true) => useOptions("units", (u) => `${u.propertyName} · ${u.code}`, enabled);
const useLeaseOptions = (enabled = true) => useOptions("leases", (l) => `${l.unitLabel} · ${l.tenantNames} (${l.number})`, enabled);

export function PropertiesPage() {
  const fields: Field[] = [
    { name: "code", label: "Code", required: true }, { name: "name", label: "Name", required: true },
    { name: "type", label: "Type", type: "select", options: ["residential", "commercial", "mixed"], initial: "residential", required: true },
    { name: "address", label: "Address", required: true }, { name: "city", label: "City" }, { name: "district", label: "District" }, { name: "postalCode", label: "Postal code" },
    { name: "description", label: "Description", type: "textarea" }, { name: "active", label: "Active", type: "check", initial: true }
  ];
  return <RecordList title="Properties" op="properties.list" create={[{ op: "properties.create", roles: ADMIN, fields }]}
    actions={[{ label: "Edit", op: "properties.update", roles: MANAGE, fields, edit: true }]}
    columns={[
      { header: "Code", value: (r) => r.code }, { header: "Name", value: (r) => r.name }, { header: "Type", value: (r) => r.type },
      { header: "Address", value: (r) => [r.address, r.city].filter(Boolean).join(", ") }, { header: "Status", kind: "status", value: (r) => (r.active ? "active" : "inactive") }
    ]} />;
}

export function FloorsPage() {
  const properties = useProperties();
  return <RecordList title="Floors" op="floors.list" search={false}
    create={[{ op: "floors.create", roles: MANAGE, fields: [
      { name: "propertyId", label: "Property", type: "select", options: properties, required: true }, { name: "name", label: "Name", required: true },
      { name: "level", label: "Level", type: "number", initial: 0 }
    ] }]}
    columns={[
      { header: "Property", value: (r) => properties.find((p) => p.value === r.propertyId)?.label ?? "" }, { header: "Name", value: (r) => r.name }, { header: "Level", value: (r) => r.level }
    ]} />;
}

export function UnitsPage() {
  const staff = useIs(["admin", "manager", "accountant", "viewer"]);
  const properties = useProperties();
  const floors = useOptions("floors", (f) => `${properties.find((p) => p.value === f.propertyId)?.label ?? ""} · ${f.name}`, staff);
  const fields: Field[] = [
    { name: "code", label: "Code", required: true }, { name: "type", label: "Type", type: "select", options: ["flat", "house", "shop", "office", "other"], initial: "flat", required: true },
    { name: "floorId", label: "Floor", type: "select", options: floors }, { name: "defaultRent", label: "Default rent", type: "money" },
    { name: "bedrooms", label: "Bedrooms", type: "number" }, { name: "bathrooms", label: "Bathrooms", type: "number" }, { name: "area", label: "Area (sq ft)", type: "number" },
    { name: "description", label: "Description", type: "textarea" }
  ];
  const status: Field = { name: "status", label: "Status", type: "select", options: ["available", "reserved", "maintenance", "inactive"], required: true };
  return <RecordList title="Units" op="units.list" statuses={["available", "occupied", "reserved", "maintenance", "inactive"]}
    create={[{ op: "units.create", roles: MANAGE, fields: [{ name: "propertyId", label: "Property", type: "select", options: properties, required: true }, ...fields] }]}
    actions={[{ label: "Edit", op: "units.update", roles: MANAGE, edit: true, fields: (row) => (row.status === "occupied" ? fields : [...fields, status]) }]}
    columns={[
      { header: "Property", value: (r) => r.propertyName }, { header: "Unit", value: (r) => r.code }, { header: "Type", value: (r) => r.type },
      { header: "Bedrooms", value: (r) => r.bedrooms }, { header: "Default rent", kind: "money", value: (r) => r.defaultRent }, { header: "Status", kind: "status", value: (r) => r.status }
    ]} />;
}

const personFields: Field[] = [
  { name: "name", label: "Name", required: true }, { name: "phone", label: "Phone" }, { name: "email", label: "Email", type: "email" },
  { name: "address", label: "Address" }, { name: "active", label: "Active", type: "check", initial: true }
];
const personColumns = [
  { header: "Name", value: (r: Row) => r.name }, { header: "Phone", value: (r: Row) => r.phone }, { header: "Email", value: (r: Row) => r.email },
  { header: "Status", kind: "status" as const, value: (r: Row) => (r.active ? "active" : "inactive") }
];

export function OwnersPage() {
  return <RecordList title="Owners" op="owners.list" columns={personColumns} create={[{ op: "owners.create", roles: FINANCE, fields: personFields }]}
    actions={[{ label: "Edit", op: "owners.update", roles: FINANCE, fields: personFields, edit: true }]} />;
}

export function TenantsPage() {
  const fields: Field[] = [...personFields.slice(0, 4), { name: "emergencyName", label: "Emergency contact" }, { name: "emergencyPhone", label: "Emergency phone" }, ...personFields.slice(4)];
  return <RecordList title="Tenants" op="tenants.list" columns={personColumns} create={[{ op: "tenants.create", roles: MANAGE, fields }]}
    actions={[{ label: "Edit", op: "tenants.update", roles: MANAGE, fields, edit: true }]} />;
}

export function OwnershipPage() {
  const { org } = useOrg();
  const admin = useIs(ADMIN);
  const properties = useProperties(admin);
  const units = useUnits(admin);
  const owners = useOptions("owners", (o) => o.name, admin);
  const common: Field[] = [
    { name: "effectiveFrom", label: "Effective from", type: "date", required: true, initial: org.today },
    { name: "shares", label: "Shares (%)", type: "rows", initial: [{ bps: 10000 }], fields: [
      { name: "ownerId", label: "Owner", type: "select", options: owners, required: true }, { name: "bps", label: "Share", type: "percent", required: true }
    ] }
  ];
  const target = (value: string, label: string): Field => ({
    name: "targetId", label, type: "select", options: value === "unit" ? units : properties, required: true
  });
  const [kind, setKind] = useState<"property" | "unit">("property");
  const { tx } = useTx();
  return <RecordList title="Ownership" op="ownerships.list" search={false}
    notice={<Alert tone="info">Unit ownership replaces building ownership for that unit. A change ends the current ownership and keeps it as history.</Alert>}
    toolbar={admin ? (
      <select className="filter-select" aria-label={tx("Applies to")} value={kind} onChange={(e) => setKind(e.target.value as "property" | "unit")}>
        <option value="property">{tx("Property")}</option><option value="unit">{tx("Unit")}</option>
      </select>
    ) : null}
    create={[{ label: "Set ownership", op: "ownerships.set", roles: ADMIN, fields: [
      { name: "scope", label: "Applies to", type: "select", options: [{ value: kind, label: kind === "unit" ? "Unit" : "Property" }], initial: kind, required: true },
      target(kind, kind === "unit" ? "Unit" : "Property"), ...common
    ] }]}
    columns={[
      { header: "Applies to", value: (r) => r.targetLabel }, { header: "Type", value: (r) => (r.scope === "unit" ? "Unit" : "Property") },
      { header: "Owners", value: (r) => r.shares.map((s: Row) => `${s.ownerName} ${s.bps / 100}%`).join(", ") },
      { header: "Effective from", value: (r) => r.effectiveFrom }, { header: "Effective to", value: (r) => r.effectiveTo ?? "-" }
    ]} />;
}

export function LeasesPage() {
  const { org } = useOrg();
  const manage = useIs(MANAGE);
  const units = useUnits(manage);
  const tenants = useOptions("tenants", (t) => [t.name, t.phone].filter(Boolean).join(" · "), manage);
  const fields: Field[] = [
    { name: "unitId", label: "Unit", type: "select", options: units, required: true }, { name: "monthlyRent", label: "Monthly rent", type: "money", required: true },
    { name: "startDate", label: "Start date", type: "date", required: true }, { name: "endDate", label: "End date", type: "date", required: true },
    { name: "billingDay", label: "Billing day", type: "number", initial: 1 }, { name: "dueDay", label: "Due day", type: "number", initial: 10 },
    { name: "depositDue", label: "Agreed deposit", type: "money" }, { name: "noticeDays", label: "Notice (days)", type: "number", initial: 30 },
    { name: "tenantIds", label: "Tenants", type: "multi", options: tenants },
    { name: "charges", label: "Monthly charges", type: "rows", fields: [
      { name: "type", label: "Type", type: "select", options: CHARGES.slice(1), required: true }, { name: "description", label: "Description", required: true }, { name: "amount", label: "Amount", type: "money", required: true }
    ] },
    { name: "terms", label: "Terms", type: "textarea" }
  ];
  const isActive = (r: Row) => r.status === "active";
  return <RecordList title="Leases" op="leases.list" statuses={["draft", "active", "expired", "terminated"]} create={[{ op: "leases.save", roles: MANAGE, fields }]}
    actions={[
      { label: "Edit", op: "leases.save", roles: MANAGE, fields, edit: true, when: (r) => r.status === "draft" },
      { label: "Activate", op: "leases.activate", roles: MANAGE, when: (r) => r.status === "draft" },
      { label: "Deposit", op: "leases.deposit", roles: OFFICE, when: (r) => r.status !== "draft", fields: [
        { name: "type", label: "Type", type: "select", options: ["received", "refunded", "deducted"], required: true }, { name: "amount", label: "Amount", type: "money", required: true },
        { name: "date", label: "Date", type: "date", initial: org.today, required: true }, { name: "note", label: "Note" }
      ] },
      { label: "Change rent", op: "leases.changeRent", roles: MANAGE, when: isActive, fields: [
        { name: "from", label: "From month", type: "month", required: true }, { name: "monthlyRent", label: "Monthly rent", type: "money", required: true }
      ] },
      { label: "Renew", op: "leases.renew", roles: MANAGE, when: (r) => ["active", "expired"].includes(r.status), fields: (r) => [
        { name: "endDate", label: "End date", type: "date", required: true }, { name: "monthlyRent", label: "Monthly rent", type: "money", required: true, initial: r.monthlyRent }
      ] },
      { label: "Terminate", op: "leases.terminate", roles: MANAGE, when: isActive, fields: [{ name: "endDate", label: "End date", type: "date", initial: org.today, required: true }, reason] }
    ]}
    columns={[
      { header: "Number", value: (r) => r.number }, { header: "Unit", value: (r) => r.unitLabel }, { header: "Tenants", value: (r) => r.tenantNames },
      { header: "Start date", value: (r) => r.startDate }, { header: "End date", value: (r) => r.endDate }, { header: "Monthly rent", kind: "money", value: (r) => currentRent(r, org.today) },
      { header: "Deposit held", kind: "money", value: (r) => r.depositHeld }, { header: "Status", kind: "status", value: (r) => r.status }
    ]} />;
}

function currentRent(lease: Row, today: string): number {
  const past = (lease.adjustments as Row[]).filter((a) => a.from <= today.slice(0, 7)).sort((a, b) => a.from.localeCompare(b.from));
  return past[past.length - 1]?.monthlyRent ?? lease.monthlyRent;
}

const balance = (r: Row): number => (r.status === "void" ? 0 : r.total - r.credited - r.paid);

export function InvoicesPage() {
  const { org } = useOrg();
  const { tx } = useTx();
  const office = useIs(OFFICE);
  const leases = useLeaseOptions(office);
  const [overdue, setOverdue] = useState(false);
  const [message, setMessage] = useState("");
  const open = (r: Row) => ["issued", "partial"].includes(r.status);
  return <RecordList title="Invoices" op="invoices.list" query={overdue ? { overdue } : undefined} statuses={["issued", "partial", "paid", "void"]}
    notice={message ? <Alert tone="info">{message}</Alert> : null}
    onCreated={(op, result) => setMessage(op === "invoices.generate" ? `Created ${result.created}, already done or not due ${result.skipped}, failed ${result.failed}.` : "")}
    toolbar={<label className="check-field"><input type="checkbox" checked={overdue} onChange={(e) => setOverdue(e.target.checked)} /><span>{tx("Overdue only")}</span></label>}
    create={[
      { label: "Generate monthly invoices", op: "invoices.generate", roles: OFFICE, fields: [{ name: "period", label: "Month", type: "month", initial: org.today.slice(0, 7), required: true }] },
      { label: "Add", op: "invoices.create", roles: OFFICE, fields: [
        { name: "leaseId", label: "Lease", type: "select", options: leases, required: true }, { name: "discount", label: "Discount", type: "money" },
        { name: "issueDate", label: "Issue date", type: "date", initial: org.today, required: true }, { name: "dueDate", label: "Due date", type: "date", initial: org.today, required: true },
        { name: "items", label: "Items", type: "rows", initial: [{ type: "electricity", quantity: 1 }], fields: [
          { name: "type", label: "Type", type: "select", options: CHARGES, required: true }, { name: "description", label: "Description", required: true },
          { name: "quantity", label: "Quantity", type: "decimal", required: true }, { name: "unitPrice", label: "Unit price", type: "money", required: true }
        ] }
      ] }
    ]}
    actions={[
      { label: "Credit note", op: "invoices.credit", roles: FINANCE, when: open, fields: [{ name: "amount", label: "Amount", type: "money", required: true }, reason] },
      { label: "Void", op: "invoices.void", roles: FINANCE, when: (r) => r.status !== "void" && r.paid === 0, fields: [reason] }
    ]}
    view={{ label: "Invoice", render: (r) => <PrintDocument title="Invoice"
      details={[["Number", r.number], ["Tenant", r.tenantNames], ["Unit", r.unitLabel], ["Issue date", r.issueDate], ["Due date", r.dueDate], ["Status", r.status]]}
      lines={[...r.items.map((i: Row) => ({ label: i.quantity === 1 ? i.description : `${i.description} (${i.quantity} × ${i.unitPrice / 100})`, amount: i.amount })), ...(r.discount ? [{ label: "Discount", amount: -r.discount }] : []), ...(r.credited ? [{ label: "Credited", amount: -r.credited }] : [])]}
      totals={[["Total", r.total - r.credited], ["Paid", r.paid], ["Balance", balance(r)]]} /> }}
    columns={[
      { header: "Number", value: (r) => r.number }, { header: "Unit", value: (r) => r.unitLabel }, { header: "Tenants", value: (r) => r.tenantNames }, { header: "Due date", value: (r) => r.dueDate },
      { header: "Total", kind: "money", value: (r) => r.total - r.credited }, { header: "Balance", kind: "money", value: balance },
      { header: "Status", kind: "status", value: (r) => (open(r) && r.dueDate < org.today ? "overdue" : r.status) }
    ]} />;
}

export function PaymentsPage() {
  const { org } = useOrg();
  const leases = useLeaseOptions(useIs(OFFICE));
  const completed = (r: Row) => r.status === "completed";
  return <RecordList title="Payments" op="payments.list" statuses={["pending", "completed", "reversed"]}
    create={[{ op: "payments.create", roles: OFFICE, fields: [
      { name: "leaseId", label: "Lease", type: "select", options: leases, required: true }, { name: "amount", label: "Amount", type: "money", required: true },
      { name: "method", label: "Method", type: "select", options: ["cash", "bank", "bkash", "nagad", "other"], initial: "cash", required: true }, { name: "date", label: "Date", type: "date", initial: org.today, required: true },
      { name: "reference", label: "Reference", required: true, when: (v) => v.method !== "cash", hint: "This payment counts after it has been verified." }, { name: "note", label: "Note" }
    ] }]}
    actions={[
      { label: "Verify", op: "payments.verify", roles: FINANCE, when: (r) => r.status === "pending" },
      { label: "Apply credit", op: "payments.applyCredit", roles: FINANCE, when: (r) => completed(r) && r.unallocated > 0 },
      { label: "Refund", op: "payments.refund", roles: FINANCE, when: (r) => completed(r) && r.unallocated > 0, fields: [{ name: "amount", label: "Amount", type: "money", required: true }, reason] },
      { label: "Reverse", op: "payments.reverse", roles: FINANCE, when: (r) => r.status !== "reversed" && !r.refunds.length, fields: [reason] }
    ]}
    view={{ label: "Receipt", render: (r) => <PrintDocument title="Money receipt"
      details={[["Number", r.number], ["Date", r.date], ["Received from", r.tenantNames], ["Unit", r.unitLabel], ["Method", r.method], ["Reference", r.reference], ["Status", r.status]]}
      lines={r.status === "reversed" ? [] : r.allocations.map((a: Row) => ({ label: a.invoiceNumber, amount: a.amount }))}
      totals={[["Unused credit", r.unallocated], ["Total", r.amount]]} /> }}
    columns={[
      { header: "Number", value: (r) => r.number }, { header: "Date", value: (r) => r.date }, { header: "Unit", value: (r) => r.unitLabel }, { header: "Tenants", value: (r) => r.tenantNames },
      { header: "Method", value: (r) => r.method }, { header: "Amount", kind: "money", value: (r) => r.amount }, { header: "Unused credit", kind: "money", value: (r) => (completed(r) ? r.unallocated : 0) }, { header: "Status", kind: "status", value: (r) => r.status }
    ]} />;
}

export function ExpensesPage() {
  const { org } = useOrg();
  const office = useIs(OFFICE);
  const properties = useProperties(office);
  const units = useUnits(office);
  const owners = useOptions("owners", (o) => o.name, office);
  return <RecordList title="Expenses" op="expenses.list" statuses={["active", "void"]}
    create={[{ op: "expenses.create", roles: OFFICE, fields: [
      { name: "propertyId", label: "Property", type: "select", options: properties, required: true }, { name: "unitId", label: "Unit", type: "select", options: units },
      { name: "category", label: "Category", required: true }, { name: "amount", label: "Amount", type: "money", required: true },
      { name: "date", label: "Date", type: "date", initial: org.today, required: true }, { name: "ownerId", label: "Charge to one owner", type: "select", options: owners }, { name: "description", label: "Description", type: "textarea" }
    ] }]}
    actions={[{ label: "Void", op: "expenses.void", roles: FINANCE, when: (r) => r.status === "active" && !r.settledFor.length, fields: [reason] }]}
    columns={[
      { header: "Date", value: (r) => r.date }, { header: "Property", value: (r) => r.propertyName }, { header: "Unit", value: (r) => r.unitLabel || "-" }, { header: "Category", value: (r) => r.category },
      { header: "Description", value: (r) => r.description }, { header: "Amount", kind: "money", value: (r) => r.amount }, { header: "Status", kind: "status", value: (r) => r.status }
    ]} />;
}

export function AuditPage() {
  return <RecordList title="Audit history" op="audit.list" columns={[
    { header: "Time", value: (r) => new Date(r.at).toLocaleString() }, { header: "Member", value: (r) => r.email }, { header: "Action", value: (r) => r.action }, { header: "Record", value: (r) => r.entity },
    { header: "Description", value: (r) => <code className="audit-details">{JSON.stringify(r.details)}</code> }
  ]} />;
}

export function TeamPage() {
  const properties = useProperties();
  const owners = useOptions("owners", (o) => o.name);
  const tenants = useOptions("tenants", (t) => t.name);
  const access: Field[] = [
    { name: "role", label: "Role", type: "select", options: ["admin", "manager", "accountant", "viewer", "owner", "tenant"], required: true },
    { name: "propertyIds", label: "Assigned properties", type: "multi", options: properties, when: (v) => v.role === "manager" },
    { name: "ownerId", label: "Owner", type: "select", options: owners, required: true, when: (v) => v.role === "owner" },
    { name: "tenantId", label: "Tenant", type: "select", options: tenants, required: true, when: (v) => v.role === "tenant" },
    { name: "active", label: "Active", type: "check", initial: true }
  ];
  return <RecordList title="Team" op="members.list" search={false}
    notice={<Alert tone="info">Adding a member gives access to this organization. The person also needs a sign-in account with the same email address.</Alert>}
    create={[{ op: "members.save", roles: ADMIN, fields: [{ name: "email", label: "Email", type: "email", required: true }, ...access] }]}
    actions={[{ label: "Edit", op: "members.save", roles: ADMIN, fields: access, edit: true }]}
    columns={[{ header: "Email", value: (r) => r.email }, { header: "Role", value: (r) => r.role }, { header: "Status", kind: "status", value: (r) => (!r.active ? "inactive" : r.userId ? "active" : "pending") }]} />;
}
