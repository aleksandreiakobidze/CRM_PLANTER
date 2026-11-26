import Link from "next/link";
import { RecordList } from "@/components/record-list";
import { importPlanterFinancialsAction } from "@/server/actions/finance-actions";
import { can } from "@/server/auth/permissions";
import { getActor } from "@/server/auth/session";
import { getDb } from "@/server/db";
import { D, moneyText } from "@/server/money";
import { docStatus } from "@/server/labels";
import { Badge } from "@/components/ui/badge";
import { docDate } from "@/components/doc-view";
import { financeSheetApplied } from "@/server/features/finance/import-planter-financials";
import { loadInvoiceSources } from "@/server/features/finance/invoice-source";

export default async function InvoicesPage({ searchParams }: { searchParams: Promise<{ sheet?: string }> }) {
  const actor = await getActor();
  if (!actor.permissions.has("finance.read")) return <p>ფინანსებზე წვდომა არ გაქვთ.</p>;
  const params = await searchParams;
  const sheetApplied = await financeSheetApplied(actor.organizationId);
  const invoices = await getDb().invoice.findMany({
    where: { organizationId: actor.organizationId },
    include: { customer: true, order: true, allocations: true },
    orderBy: { createdAt: "desc" },
  });
  const sources = await loadInvoiceSources(actor.organizationId, invoices);
  return (
    <section className="grid">
      <div className="row">
        <h1>ინვოისები</h1>
        <div className="actions">
          <Link className="button secondary" href="/export/invoices">Excel</Link>
          <Link className="button secondary" href="/finance/bank">ბანკის ამონაწერი</Link>
        </div>
      </div>
      {params.sheet ? <p className="ok">ფინანსური ფურცელი შეტანილია.</p> : null}
      {can(actor, "finance.write") && !sheetApplied ? (
        <form action={importPlanterFinancialsAction}>
          <button type="submit">ფინანსური ფურცლის შეტანა</button>
        </form>
      ) : null}
      <RecordList
        storageKey="invoices"
        empty="ინვოისი ჯერ არ არის."
        columns={[
          { key: "number", header: "ნომერი" },
          { key: "source", header: "წყარო" },
          { key: "customer", header: "კლიენტი" },
          { key: "date", header: "თარიღი" },
          { key: "status", header: "სტატუსი" },
          { key: "total", header: "ჯამი" },
          { key: "left", header: "დარჩენილი" },
        ]}
        rows={invoices.map((invoice) => {
          const allocated = invoice.allocations.reduce((sum, row) => sum.plus(D(row.amount)), D("0"));
          const left = D(invoice.total).minus(allocated);
          const badge = docStatus("invoice", invoice.status === "posted" && D(invoice.total).gt(0) && left.lte(0) ? "paid" : invoice.status);
          const source = sources.get(invoice.id);
          return {
            id: invoice.id,
            cells: {
              number: <Link href={`/finance/invoices/${invoice.id}`}>{invoice.number ?? "დრაფტი"}</Link>,
              source: source ? <Link href={source.href}>{source.label}</Link> : "",
              customer: invoice.customer.name,
              date: docDate(invoice.issuedOn),
              status: <Badge variant={badge.tone}>{badge.label}</Badge>,
              total: moneyText(D(invoice.total)),
              left: moneyText(left),
            },
          };
        })}
      />
    </section>
  );
}
