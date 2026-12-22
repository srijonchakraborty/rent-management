import { useQuery } from "@tanstack/react-query";
import { blocksClient } from "../blocks/client";
import { useOrg } from "../../app/providers/OrgProvider";

/** Records come from one API and are displayed field by field, so they stay loosely typed here. */
export type Row = Record<string, any> & { _id: string };
export type Role = "admin" | "manager" | "accountant" | "viewer" | "owner" | "tenant";
export type Org = Row & { name: string; role: Role; today: string };
export type Page = { items: Row[]; totalCount: number };

export async function rentCall<T = any>(op: string, data: Record<string, unknown> = {}, orgId?: string): Promise<T> {
  const answer = await blocksClient.logic.functions.call<{ result: T }>("rent-api", { method: "POST", body: { op, orgId, data } });
  return answer.result;
}

export function useRent<T = Page>(op: string, data: Record<string, unknown> = {}, enabled = true) {
  const { org } = useOrg();
  return useQuery({
    enabled,
    queryFn: () => rentCall<T>(op, data, org._id),
    queryKey: ["rent", org._id, op, data]
  });
}

export type Option = { value: string; label: string };

export function useOptions(name: string, label: (row: Row) => string, enabled = true): Option[] {
  const query = useRent(`${name}.list`, { pageSize: 500 }, enabled);
  return (query.data?.items ?? []).filter((row) => row.active !== false).map((row) => ({ value: row._id, label: label(row) }));
}

export function errorText(error: unknown): string {
  return error instanceof Error && error.message ? error.message : "Something went wrong";
}

/** Money is stored in paisa and shown in taka. */
export function formatMoney(paisa: number, language: string): string {
  const locale = language.startsWith("bn") ? "bn-BD" : "en-BD";
  return `৳${new Intl.NumberFormat(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format((paisa ?? 0) / 100)}`;
}

export function downloadCsv(name: string, header: string[], rows: (string | number)[][]) {
  const cell = (value: string | number) => {
    // A leading = + - @ in text would run as a formula in Excel.
    const text = typeof value === "string" && /^[=+\-@\t\r]/.test(value) ? `'${value}` : String(value);
    return `"${text.replace(/"/g, '""')}"`;
  };
  const csv = `\uFEFF${[header, ...rows].map((row) => row.map(cell).join(",")).join("\r\n")}`;
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
  const link = Object.assign(document.createElement("a"), { href: url, download: `${name}.csv` });
  link.click();
  URL.revokeObjectURL(url);
}
