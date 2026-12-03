"use client";

import { useMemo, useState } from "react";
import { D, moneyPrint } from "@/server/money";

const KINDS = [
  { value: "material", label: "მასალა" },
  { value: "labor", label: "სამუშაო" },
  { value: "transport", label: "ტრანსპორტი" },
];

type Row = { key: string; kind: string; description: string; quantity: string; amount: string };
type InitialLine = { kind: string; description: string; quantity: string; amount: string };

function blank(): Row {
  return { key: crypto.randomUUID(), kind: "material", description: "", quantity: "1", amount: "" };
}

export function ProjectLineEditor({ initial }: { initial?: InitialLine[] }) {
  const [rows, setRows] = useState<Row[]>(() =>
    initial && initial.length > 0
      ? initial.map((line) => ({ key: crypto.randomUUID(), ...line }))
      : [blank()],
  );
  const payload = useMemo(
    () => JSON.stringify(rows.map(({ kind, description, quantity, amount }) => ({ kind, description, quantity, amount }))),
    [rows],
  );
  const total = rows.reduce((sum, row) => {
    try {
      return sum.plus(D(row.amount.trim().replace(",", ".") || "0"));
    } catch {
      return sum;
    }
  }, D(0));

  function patch(key: string, next: Partial<Row>) {
    setRows((current) => current.map((row) => (row.key === key ? { ...row, ...next } : row)));
  }

  return (
    <div className="lines">
      <input type="hidden" name="lines" value={payload} />
      <table>
        <thead>
          <tr>
            <th>ტიპი</th>
            <th>აღწერა</th>
            <th>რაოდენობა</th>
            <th>თანხა</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.key}>
              <td>
                <select aria-label="ტიპი" value={row.kind} onChange={(event) => patch(row.key, { kind: event.target.value })}>
                  {KINDS.map((kind) => <option key={kind.value} value={kind.value}>{kind.label}</option>)}
                </select>
              </td>
              <td><input aria-label="აღწერა" value={row.description} onChange={(event) => patch(row.key, { description: event.target.value })} /></td>
              <td><input aria-label="რაოდენობა" value={row.quantity} onChange={(event) => patch(row.key, { quantity: event.target.value })} /></td>
              <td><input aria-label="თანხა" inputMode="decimal" value={row.amount} onChange={(event) => patch(row.key, { amount: event.target.value })} /></td>
              <td>
                <button type="button" className="secondary" onClick={() => setRows((current) => current.length === 1 ? [blank()] : current.filter((item) => item.key !== row.key))}>
                  წაშლა
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="line-actions">
        <button type="button" className="secondary" onClick={() => setRows((current) => [...current, blank()])}>ხაზის დამატება</button>
        <strong>ჯამი {moneyPrint(total)} ₾</strong>
      </div>
    </div>
  );
}
