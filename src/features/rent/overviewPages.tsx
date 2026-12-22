import { useState } from "react";
import type { ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useOrg } from "../../app/providers/OrgProvider";
import { useTx } from "../../lib/i18n/bn";
import { downloadCsv, errorText, formatMoney, useOptions, useRent } from "../../lib/rent/api";
import type { Role, Row } from "../../lib/rent/api";
import { PrintDocument } from "../../shared/rent/PrintDocument";
import { RecordForm } from "../../shared/rent/RecordForm";
import type { Field } from "../../shared/rent/RecordForm";
import { RecordList } from "../../shared/rent/RecordList";
import { DataTable } from "../../shared/ui/DataTable";
import { ErrorState } from "../../shared/ui/ErrorState";
import { FormField } from "../../shared/ui/FormField";
import { PageHeader } from "../../shared/ui/PageHeader";
import { Skeleton } from "../../shared/ui/Skeleton";

function Card({ label, value, note }: { label: string; value: ReactNode; note?: ReactNode }) {
  const { tx } = useTx();
  return <div className="stat-card"><span>{tx(label)}</span><strong>{value}</strong>{note ? <small>{note}</small> : null}</div>;
}

export function DashboardPage() {
  const { org } = useOrg();
  const { language, tx } = useTx();
  const query = useRent<Row>("reports.dashboard");
  if (query.isPending) return <Skeleton className="skeleton-line-lg" />;
  if (query.error) return <ErrorState message={errorText(query.error)} onRetry={() => void query.refetch()} />;
  const d = query.data;
  const money = (value: number) => formatMoney(value, language);
  const units = Object.values(d.units as Record<string, number>).reduce((a, b) => a + b, 0);
  const isTenant = org.role === "tenant";
  const finance = ["admin", "accountant", "viewer"].includes(org.role);
  return (
    <section>
      <PageHeader title={tx("Dashboard")} subtitle={`${org.name} · ${org.today}`} />
      <div className="stat-grid">
        {isTenant ? null : <>
          <Card label="Properties" value={d.properties} />
          <Card label="Occupied units" value={`${d.units.occupied ?? 0} / ${units}`} note={units ? `${Math.round(((d.units.occupied ?? 0) / units) * 100)}%` : null} />
        </>}
        <Card label="Billed this month" value={money(d.billed)} />
        <Card label="Collected this month" value={money(d.collected)} />
        <Card label="Outstanding" value={money(d.outstanding.total)} note={d.outstanding.count} />
        <Card label="Overdue" value={money(d.overdue.total)} note={d.overdue.count} />
        {isTenant ? null : <Card label="Expenses this month" value={money(d.expenses)} />}
        <Card label="Payments to verify" value={money(d.pendingPayments.total)} note={d.pendingPayments.count} />
        {finance ? <Card label="Settlements in progress" value={money(d.pendingSettlements.total)} note={d.pendingSettlements.count} /> : null}
      </div>
      {d.expiringLeases.length ? <>
        <h3>{tx("Leases ending soon")}</h3>
        <DataTable<Row> rows={d.expiringLeases} columns={[
          { key: "number", header: tx("Number"), render: (r) => r.number }, { key: "unit", header: tx("Unit"), render: (r) => r.unitLabel },
          { key: "tenants", header: tx("Tenants"), render: (r) => r.tenantNames }, { key: "end", header: tx("End date"), render: (r) => r.endDate }
        ]} />
      </> : null}
    </section>
  );
}

const statement = (s: Row) => <PrintDocument title="Statement"
  details={[["Number", s.number ?? "Preview"], ["Owner", s.ownerName], ["Settle up to", s.periodEnd], ["Status", s.status ?? "draft"]]}
  lines={s.items.map((i: Row) => ({ label: `${i.date} · ${i.description}`, amount: i.amount }))}
  totals={[["Income", s.income], ["Expenses", -s.expenses], ["Management fee", -s.fee], ["Net payable", s.net]]} />;

export function SettlementsPage() {
  const { org } = useOrg();
  const { tx } = useTx();
  const finance: Role[] = ["admin", "accountant"];
  const canPrepare = finance.includes(org.role);
  const owners = useOptions("owners", (o) => o.name, canPrepare);
  const [ownerId, setOwnerId] = useState("");
  const [periodEnd, setPeriodEnd] = useState(org.today);
  const preview = useRent<Row>("settlements.preview", { ownerId, periodEnd }, canPrepare && Boolean(ownerId && periodEnd));
  const fields: Field[] = [
    { name: "ownerId", label: "Owner", type: "select", options: owners, required: true, initial: ownerId }, { name: "periodEnd", label: "Settle up to", type: "date", required: true, initial: periodEnd }
  ];
  return <>
    <RecordList title="Settlements" op="settlements.list" statuses={["draft", "approved", "paid", "cancelled"]}
      create={[{ label: "Prepare settlement", op: "settlements.create", roles: finance, fields }]}
      actions={[
        { label: "Approve", op: "settlements.move", roles: ["admin"], when: (r) => r.status === "draft", extra: () => ({ status: "approved" }) },
        { label: "Mark paid", op: "settlements.move", roles: ["admin"], when: (r) => r.status === "approved", extra: () => ({ status: "paid" }), fields: [{ name: "reference", label: "Reference", required: true }] },
        { label: "Cancel", op: "settlements.move", roles: ["admin"], when: (r) => ["draft", "approved"].includes(r.status), extra: () => ({ status: "cancelled" }) }
      ]}
      view={{ label: "Statement", render: statement }}
      columns={[
        { header: "Number", value: (r) => r.number }, { header: "Owner", value: (r) => r.ownerName }, { header: "Settle up to", value: (r) => r.periodEnd }, { header: "Income", kind: "money", value: (r) => r.income },
        { header: "Expenses", kind: "money", value: (r) => r.expenses }, { header: "Management fee", kind: "money", value: (r) => r.fee }, { header: "Net payable", kind: "money", value: (r) => r.net }, { header: "Status", kind: "status", value: (r) => r.status }
      ]} />
    {canPrepare ? (
      <section className="preview-panel">
        <h3>{tx("Preview")}</h3>
        <div className="filter-grid">
          <label className="form-field"><span>{tx("Owner")}</span>
            <select value={ownerId} onChange={(e) => setOwnerId(e.target.value)}><option value="">{tx("Select...")}</option>{owners.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select>
          </label>
          <FormField label={tx("Settle up to")} type="date" max={org.today} value={periodEnd} onChange={(e) => setPeriodEnd(e.target.value)} />
        </div>
        {preview.error ? <ErrorState message={errorText(preview.error)} /> : preview.data ? statement(preview.data) : null}
      </section>
    ) : null}
  </>;
}

export function ReportsPage() {
  const { org } = useOrg();
  const { language, tx } = useTx();
  const [from, setFrom] = useState(`${org.today.slice(0, 7)}-01`);
  const [to, setTo] = useState(org.today);
  const query = useRent<Row[]>("reports.properties", { from, to }, Boolean(from && to));
  const keys = ["billed", "collected", "expenses", "net", "outstanding"] as const;
  const labels = ["Billed", "Collected", "Expenses", "Net", "Outstanding"];
  const rows = query.data ?? [];
  const all: Row = { _id: "total", name: tx("Total"), ...Object.fromEntries(keys.map((k) => [k, rows.reduce((sum, r) => sum + r[k], 0)])) };
  return (
    <section>
      <PageHeader title={tx("Reports")} subtitle={org.name} actions={<>
        <button className="icon-button" disabled={!rows.length} onClick={() => downloadCsv(`rent-${from}-${to}`, ["Property", ...labels], rows.map((r) => [r.name, ...keys.map((k) => r[k] / 100)]))}>{tx("Export CSV")}</button>
        <button className="icon-button" onClick={() => window.print()}>{tx("Print")}</button>
      </>} />
      <div className="filter-grid">
        <FormField label={tx("From")} type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
        <FormField label={tx("To")} type="date" value={to} onChange={(e) => setTo(e.target.value)} />
      </div>
      {query.error ? <ErrorState message={errorText(query.error)} /> : <DataTable rows={[...rows, all]} columns={[
        { key: "name", header: tx("Property"), render: (r) => r.name },
        ...keys.map((k, i) => ({ key: k, header: tx(labels[i] ?? k), render: (r: Row) => <span className="money">{formatMoney(r[k], language)}</span> }))
      ]} />}
    </section>
  );
}

export function SettingsPage() {
  const { org } = useOrg();
  const { language, tx } = useTx();
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState(false);
  const fields: Field[] = [
    { name: "name", label: "Name", required: true }, { name: "phone", label: "Phone" }, { name: "address", label: "Address" }, { name: "timezone", label: "Timezone", required: true },
    { name: "incomeBasis", label: "Owner income is based on", type: "select", options: ["collected", "billed"], required: true }, { name: "managementFeeBps", label: "Management fee (%)", type: "percent" },
    { name: "prorate", label: "Prorate part months", type: "check" }
  ];
  const show = (field: Field): string => {
    const value = org[field.name];
    if (field.type === "check") return value ? "✓" : "✗";
    return field.type === "percent" ? `${new Intl.NumberFormat(language).format(value / 100)}%` : tx(String(value || "-"));
  };
  return (
    <section>
      <PageHeader title={tx("Settings")} subtitle={org.name} actions={<button className="primary-button" onClick={() => setEditing(true)}>{tx("Edit")}</button>} />
      <div className="stat-grid">{fields.map((f) => <Card key={f.name} label={f.label} value={show(f)} />)}</div>
      {editing ? <RecordForm title="Settings" op="orgs.update" fields={fields} record={org} onClose={() => setEditing(false)} onDone={() => void queryClient.invalidateQueries({ queryKey: ["orgs"] })} /> : null}
    </section>
  );
}
