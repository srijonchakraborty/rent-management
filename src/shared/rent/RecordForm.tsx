import { useState } from "react";
import type { FormEvent } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Plus, X } from "lucide-react";
import { useOrg } from "../../app/providers/OrgProvider";
import { useTx } from "../../lib/i18n/bn";
import { errorText, rentCall } from "../../lib/rent/api";
import type { Option, Row } from "../../lib/rent/api";
import { Alert } from "../ui/Alert";
import { Modal } from "../ui/Modal";

export type Field = {
  name: string;
  label: string;
  type?: "text" | "email" | "number" | "decimal" | "money" | "percent" | "date" | "month" | "select" | "multi" | "check" | "textarea" | "rows";
  options?: readonly string[] | Option[];
  required?: boolean;
  initial?: unknown;
  /** Columns of a "rows" field. */
  fields?: Field[];
  hint?: string;
  /** Hides the field depending on the other values. */
  when?: (values: Values) => boolean;
};
type Values = Record<string, any>;

const toOptions = (options: Field["options"] = []): Option[] => options.map((o) => (typeof o === "string" ? { value: o, label: o } : o));

function initialValue(field: Field, record?: Record<string, any>): any {
  const stored = record?.[field.name] ?? field.initial;
  switch (field.type) {
    case "money": case "percent": return typeof stored === "number" ? String(stored / 100) : "";
    case "number": case "decimal": return stored === undefined || stored === null ? "" : String(stored);
    case "check": return stored ?? false;
    case "multi": return stored ?? [];
    case "rows": return ((stored as Values[]) ?? []).map((row) => initialValues(field.fields ?? [], row));
    default: return stored ?? "";
  }
}
const initialValues = (fields: Field[], record?: Record<string, any>): Values => Object.fromEntries(fields.map((f) => [f.name, initialValue(f, record)]));

/** Turns what was typed into API values: taka to paisa, percent to basis points. */
function parse(fields: Field[], values: Values): Values {
  const out: Values = {};
  for (const field of fields) {
    if (field.when && !field.when(values)) continue;
    const value = values[field.name];
    switch (field.type) {
      case "money": case "percent": if (value !== "") out[field.name] = Math.round(Number(value) * 100); break;
      case "number": case "decimal": if (value !== "") out[field.name] = Number(value); break;
      case "rows": out[field.name] = (value as Values[]).map((row) => parse(field.fields ?? [], row)); break;
      case "select": out[field.name] = value || null; break;
      default: out[field.name] = value;
    }
  }
  return out;
}

function Input({ field, value, onChange }: { field: Field; value: any; onChange: (value: any) => void }) {
  const { tx } = useTx();
  const label = `${tx(field.label)}${field.required ? " *" : ""}`;
  if (field.type === "check") {
    return <label className="check-field"><input type="checkbox" checked={value} onChange={(e) => onChange(e.target.checked)} /><span>{label}</span></label>;
  }
  if (field.type === "rows") {
    const columns = field.fields ?? [];
    return (
      <fieldset className="rows-field">
        <legend>{label}</legend>
        {(value as Values[]).map((row, index) => (
          <div className="rows-line" key={index}>
            {columns.map((column) => (
              <Input key={column.name} field={column} value={row[column.name]} onChange={(next) => onChange((value as Values[]).map((r, i) => (i === index ? { ...r, [column.name]: next } : r)))} />
            ))}
            <button type="button" className="icon-button" aria-label={tx("Remove")} onClick={() => onChange((value as Values[]).filter((_, i) => i !== index))}><X size={16} /></button>
          </div>
        ))}
        <button type="button" className="link-button" onClick={() => onChange([...(value as Values[]), initialValues(columns)])}><Plus size={14} /> {tx("Add row")}</button>
      </fieldset>
    );
  }
  if (field.type === "multi") {
    return (
      <fieldset className="rows-field">
        <legend>{label}</legend>
        <div className="multi-list">
          {toOptions(field.options).map((option) => (
            <label className="check-field" key={option.value}>
              <input type="checkbox" checked={value.includes(option.value)} onChange={(e) => onChange(e.target.checked ? [...value, option.value] : value.filter((v: string) => v !== option.value))} />
              <span>{option.label}</span>
            </label>
          ))}
        </div>
      </fieldset>
    );
  }
  const common = { required: field.required, value, onChange: (e: { target: { value: string } }) => onChange(e.target.value) };
  const numeric = field.type === "money" || field.type === "percent" || field.type === "decimal";
  return (
    <label className={`form-field${field.type === "textarea" ? " wide" : ""}`}>
      <span>{label}</span>
      {field.type === "select" ? (
        <select {...common}>
          <option value="">{tx("Select...")}</option>
          {toOptions(field.options).map((o) => <option key={o.value} value={o.value}>{tx(o.label)}</option>)}
        </select>
      ) : field.type === "textarea" ? <textarea rows={3} {...common} /> : (
        <input {...common} type={numeric ? "number" : field.type ?? "text"} step={field.type === "decimal" ? "any" : numeric ? "0.01" : undefined} min={numeric ? 0 : undefined} />
      )}
      {field.hint ? <small>{tx(field.hint)}</small> : null}
    </label>
  );
}

type Props = {
  title: string;
  op: string;
  fields: Field[];
  record?: Record<string, any>;
  /** Sent with the form values, for example the record id. */
  extra?: Record<string, unknown>;
  message?: string;
  onClose: () => void;
  onDone?: (result: any) => void;
};

/** One form for every create, edit and action. Without fields it works as a confirmation. */
export function RecordForm({ title, op, fields, record, extra, message, onClose, onDone }: Props) {
  const { org } = useOrg();
  const { tx } = useTx();
  const queryClient = useQueryClient();
  const [values, setValues] = useState<Values>(() => initialValues(fields, record));
  // One key per opened form lets the server recognize a repeated submit.
  const [clientKey] = useState(() => crypto.randomUUID());
  const mutation = useMutation({
    mutationFn: () => rentCall<Row>(op, { ...parse(fields, values), clientKey, ...extra }, org._id),
    onSuccess: async (result) => {
      await queryClient.invalidateQueries({ queryKey: ["rent"] });
      onDone?.(result);
      onClose();
    }
  });
  function submit(event: FormEvent) {
    event.preventDefault();
    if (!mutation.isPending) mutation.mutate();
  }
  return (
    <Modal title={tx(title)} onClose={onClose}>
      <form className="record-form" onSubmit={submit}>
        {message ? <p>{message}</p> : null}
        <div className="form-grid">
          {fields.filter((f) => !f.when || f.when(values)).map((field) => (
            <Input key={field.name} field={field} value={values[field.name]} onChange={(next) => setValues((v) => ({ ...v, [field.name]: next }))} />
          ))}
        </div>
        {mutation.error ? <Alert tone="error">{errorText(mutation.error)}</Alert> : null}
        <div className="modal-actions">
          <button type="button" className="icon-button" onClick={onClose}>{tx("Cancel")}</button>
          <button className="primary-button" disabled={mutation.isPending}>{tx(fields.length ? "Save" : "Confirm")}</button>
        </div>
      </form>
    </Modal>
  );
}
