import { useOrg } from "../../app/providers/OrgProvider";
import { useTx } from "../../lib/i18n/bn";
import { formatMoney } from "../../lib/rent/api";

type Props = {
  title: string;
  details: [string, string][];
  lines: { label: string; amount: number }[];
  totals: [string, number][];
};

/** A printable receipt, invoice or statement in the selected language. The browser can also save it as PDF. */
export function PrintDocument({ title, details, lines, totals }: Props) {
  const { org } = useOrg();
  const { language, tx } = useTx();
  return (
    <>
      <div className="print-document">
        <header><h2>{org.name}</h2><p>{[org.address, org.phone].filter(Boolean).join(" · ")}</p><h3>{tx(title)}</h3></header>
        <dl>{details.map(([label, value]) => <div key={label}><dt>{tx(label)}</dt><dd>{tx(value || "-")}</dd></div>)}</dl>
        <table><tbody>
          {lines.map((line, i) => <tr key={i}><td>{tx(line.label)}</td><td className="money">{formatMoney(line.amount, language)}</td></tr>)}
          {totals.map(([label, amount]) => <tr key={label} className="print-total"><td>{tx(label)}</td><td className="money">{formatMoney(amount, language)}</td></tr>)}
        </tbody></table>
      </div>
      <div className="modal-actions"><button className="primary-button" onClick={() => window.print()}>{tx("Print")}</button></div>
    </>
  );
}
