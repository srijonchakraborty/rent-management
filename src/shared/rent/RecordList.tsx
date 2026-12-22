import { useState } from "react";
import type { ReactNode } from "react";
import { Plus, Search } from "lucide-react";
import { useOrg } from "../../app/providers/OrgProvider";
import { useTx } from "../../lib/i18n/bn";
import { errorText, formatMoney, useRent } from "../../lib/rent/api";
import type { Role, Row } from "../../lib/rent/api";
import { DataTable } from "../ui/DataTable";
import { EmptyState } from "../ui/EmptyState";
import { ErrorState } from "../ui/ErrorState";
import { Modal } from "../ui/Modal";
import { PageHeader } from "../ui/PageHeader";
import { Skeleton } from "../ui/Skeleton";
import { StatusPill } from "../ui/StatusPill";
import { RecordForm } from "./RecordForm";
import type { Field } from "./RecordForm";

export type Column = { header: string; value: (row: Row) => ReactNode; kind?: "money" | "status" | "text" };
export type Action = {
  label: string;
  op: string;
  roles: Role[];
  fields?: Field[] | ((row: Row) => Field[]);
  /** Pre-fills the form from the record. */
  edit?: boolean;
  when?: (row: Row) => boolean;
  extra?: (row: Row) => Record<string, unknown>;
};
type Props = {
  title: string;
  op: string;
  columns: Column[];
  query?: Record<string, unknown>;
  create?: { label?: string; op: string; roles: Role[]; fields: Field[] }[];
  actions?: Action[];
  statuses?: string[];
  search?: boolean;
  view?: { label: string; render: (row: Row) => ReactNode };
  toolbar?: ReactNode;
  notice?: ReactNode;
  onCreated?: (op: string, result: any) => void;
};

const GOOD = ["active", "paid", "completed", "occupied", "approved"];
const WARN = ["overdue", "pending", "partial", "maintenance", "reversed", "draft"];

export function Status({ value }: { value: string }) {
  const { tx } = useTx();
  return <StatusPill tone={GOOD.includes(value) ? "good" : WARN.includes(value) ? "warn" : "neutral"}>{tx(value)}</StatusPill>;
}

export function RecordList({ title, op, columns, query, create = [], actions = [], statuses, search = true, view, toolbar, notice, onCreated }: Props) {
  const { org } = useOrg();
  const { language, tx } = useTx();
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("");
  const [page, setPage] = useState(1);
  const [form, setForm] = useState<{ title: string; op: string; fields: Field[]; record?: Row; extra?: Record<string, unknown> } | null>(null);
  const [viewed, setViewed] = useState<Row | null>(null);
  const pageSize = 25;
  const list = useRent(op, { ...query, page, pageSize, ...(q ? { q } : {}), ...(status ? { status } : {}) });
  const rows = list.data?.items ?? [];
  const pages = Math.max(1, Math.ceil((list.data?.totalCount ?? 0) / pageSize));
  const allowed = actions.filter((a) => a.roles.includes(org.role));

  const cell = (column: Column, row: Row): ReactNode => {
    const value = column.value(row);
    if (column.kind === "money") return <span className="money">{formatMoney(Number(value), language)}</span>;
    if (column.kind === "status") return <Status value={String(value)} />;
    return typeof value === "string" ? tx(value) : value;
  };

  return (
    <section>
      <PageHeader title={tx(title)} subtitle={org.name} actions={create.filter((c) => c.roles.includes(org.role)).map((c) => (
        <button key={c.op} className="primary-button" onClick={() => setForm({ title: c.label ?? "Add", op: c.op, fields: c.fields })}><Plus size={16} />{tx(c.label ?? "Add")}</button>
      ))} />
      {notice}
      <div className="toolbar">
        {search ? <label className="search-box"><Search size={16} /><input aria-label={tx("Search")} placeholder={tx("Search")} value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} /></label> : <span />}
        <div className="toolbar-actions">
          {toolbar}
          {statuses ? (
            <select className="filter-select" aria-label={tx("Status")} value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }}>
              <option value="">{tx("All")}</option>
              {statuses.map((s) => <option key={s} value={s}>{tx(s)}</option>)}
            </select>
          ) : null}
        </div>
      </div>
      {list.isPending ? <Skeleton className="skeleton-line-lg" /> : list.error ? <ErrorState message={errorText(list.error)} onRetry={() => void list.refetch()} /> : !rows.length ? (
        <EmptyState title={tx("Nothing here yet")} description="" />
      ) : (
        <DataTable rows={rows} columns={[
          ...columns.map((c) => ({ key: c.header, header: tx(c.header), render: (row: Row) => cell(c, row) })),
          { key: "actions", header: "", render: (row: Row) => (
            <div className="row-actions">
              {view ? <button className="link-button" onClick={() => setViewed(row)}>{tx(view.label)}</button> : null}
              {allowed.filter((a) => !a.when || a.when(row)).map((a) => (
                <button key={a.label} className="link-button" onClick={() => setForm({
                  title: a.label, op: a.op, fields: typeof a.fields === "function" ? a.fields(row) : a.fields ?? [],
                  record: a.edit ? row : undefined, extra: { id: row._id, ...a.extra?.(row) }
                })}>{tx(a.label)}</button>
              ))}
            </div>
          ) }
        ]} />
      )}
      {pages > 1 ? (
        <div className="pagination">
          <span>{page} / {pages}</span>
          <div className="pagination-controls">
            <button className="icon-button" disabled={page <= 1} onClick={() => setPage(page - 1)}>{tx("Previous")}</button>
            <button className="icon-button" disabled={page >= pages} onClick={() => setPage(page + 1)}>{tx("Next")}</button>
          </div>
        </div>
      ) : null}
      {form ? <RecordForm {...form} onClose={() => setForm(null)} onDone={(result) => onCreated?.(form.op, result)} /> : null}
      {viewed && view ? <Modal title={tx(view.label)} onClose={() => setViewed(null)}>{view.render(viewed)}</Modal> : null}
    </section>
  );
}
