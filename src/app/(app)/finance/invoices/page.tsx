import Link from "next/link";
import { docDate } from "@/components/doc-view";
import { PeriodNote } from "@/components/period-note";
import { RecordList } from "@/components/record-list";
import { Badge } from "@/components/ui/badge";
import { importPlanterFinancialsAction } from "@/server/actions/finance-actions";
import { can } from "@/server/auth/permissions";
import { getActor } from "@/server/auth/session";
import { getDb } from "@/server/db";
import { financeSheetApplied } from "@/server/features/finance/import-planter-financials";
import { loadInvoiceSources } from "@/server/features/finance/invoice-source";
import { listRange } from "@/server/features/reports/report-kit";
import { docStatus } from "@/server/labels";
import { D, moneyText, roundMoney } from "@/server/money";
import { parseDateOnly, tbilisiDateString } from "@/server/time";

const METHODS: Record<string, string> = { cash: "ნაღდი", bank: "ბანკი", online: "ონლაინ" };
const BUCKETS = ["0–30", "31–60", "61–90", "90+"];

function bucketOf(days: number) {
  return days <= 30 ? "0–30" : days <= 60 ? "31–60" : days <= 90 ? "61–90" : "90+";
}

function normalizeBucket(value?: string) {
  if (!value) return "";
  const text = value.replace("-", "–");
  return BUCKETS.includes(text) ? text : "";
}

type Search = { sheet?: string; from?: string; to?: string; status?: string; view?: string; overdue?: string; bucket?: string; asOf?: string };

export default async function InvoicesPage({ searchParams }: { searchParams: Promise<Search> }) {
  const actor = await getActor();
  if (!actor.permissions.has("finance.read")) return <p>ფინანსებზე წვდომა არ გაქვთ.</p>;
  const params = await searchParams;
  const sheetApplied = await financeSheetApplied(actor.organizationId);
  const range = listRange(params);
  const paymentsView = params.view === "payments";
  const overdueView = params.overdue === "1";
  const postedOnly = params.status === "posted";
  const bucket = normalizeBucket(params.bucket);
  const asOf = /^\d{4}-\d{2}-\d{2}$/.test(params.asOf ?? "") ? params.asOf! : tbilisiDateString();
  const asOfDate = parseDateOnly(asOf);

  const payments = paymentsView
    ? await getDb().payment.findMany({
        where: {
          organizationId: actor.organizationId,
          kind: "payment",
          ...(range ? { paidOn: { gte: parseDateOnly(range.from), lte: parseDateOnly(range.to) } } : {}),
        },
        include: { customer: true, allocations: { include: { invoice: true } } },
        orderBy: [{ paidOn: "desc" }, { createdAt: "desc" }],
      })
    : [];

  const invoices = paymentsView
    ? []
    : await getDb().invoice.findMany({
        where: {
          organizationId: actor.organizationId,
          ...(postedOnly || overdueView ? { status: "posted" } : {}),
          ...(range && postedOnly ? { issuedOn: { gte: parseDateOnly(range.from), lte: parseDateOnly(range.to) } } : {}),
        },
        include: { customer: true, order: true, allocations: true },
        orderBy: { createdAt: "desc" },
      });
  const shown = overdueView
    ? invoices.filter((invoice) => {
        const left = roundMoney(D(invoice.total).minus(invoice.allocations.reduce((sum, row) => sum.plus(D(row.amount)), D("0"))));
        if (!left.gt(0)) return false;
        const start = invoice.dueOn ?? invoice.issuedOn;
        const days = start ? Math.max(0, Math.floor((asOfDate.getTime() - start.getTime()) / 86_400_000)) : 0;
        return !bucket || bucketOf(days) === bucket;
      })
    : invoices;
  const sources = await loadInvoiceSources(actor.organizationId, shown);
  const note = paymentsView
    ? "გადახდები"
    : overdueView
      ? `ვადაგადაცილება${bucket ? ` · ${bucket}` : ""} · მდგომარეობა ${asOf.split("-").reverse().join(".")}`
      : postedOnly
        ? "გატარებული ინვოისი"
        : "";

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
      {note ? <PeriodNote from={range?.from} to={range?.to} text={note} clearHref="/finance/invoices" /> : null}
      {paymentsView ? (
        <RecordList
          storageKey="invoice-payments"
          empty="ამ პერიოდში გადახდა არ არის."
          columns={[
            { key: "date", header: "თარიღი" },
            { key: "customer", header: "კლიენტი" },
            { key: "invoice", header: "ინვოისი" },
            { key: "method", header: "მეთოდი" },
            { key: "amount", header: "თანხა" },
          ]}
          rows={payments.map((payment) => ({
            id: payment.id,
            cells: {
              date: docDate(payment.paidOn),
              customer: payment.customer.name,
              invoice: payment.allocations.length
                ? payment.allocations.map((row) => (
                    <Link key={row.id} href={`/finance/invoices/${row.invoiceId}`}>{row.invoice.number ?? "დრაფტი"}</Link>
                  ))
                : "—",
              method: METHODS[payment.method] ?? payment.method,
              amount: moneyText(D(payment.amount)),
            },
          }))}
        />
      ) : (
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
          rows={shown.map((invoice) => {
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
      )}
    </section>
  );
}
