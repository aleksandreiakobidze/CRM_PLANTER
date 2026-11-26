import Link from "next/link";
import { BoundForm } from "@/components/bound-form";
import { docDate, docMoney } from "@/components/doc-view";
import { PeriodNote } from "@/components/period-note";
import { RecordList } from "@/components/record-list";
import { Badge } from "@/components/ui/badge";
import { createSupplierAction } from "@/server/actions/ops-actions";
import { getActor } from "@/server/auth/session";
import { getDb } from "@/server/db";
import { PURCHASE_STATUS_LABEL } from "@/server/features/reports/purchase-report";
import { listRange } from "@/server/features/reports/report-kit";
import { docStatus } from "@/server/labels";
import { D } from "@/server/money";

export default async function PurchasesPage({ searchParams }: { searchParams: Promise<{ from?: string; to?: string; status?: string }> }) {
  const actor = await getActor();
  const params = await searchParams;
  const range = listRange(params);
  const open = params.status === "open";
  const named = params.status && PURCHASE_STATUS_LABEL[params.status] ? params.status : "";
  const [orders, suppliers] = await Promise.all([
    getDb().purchaseOrder.findMany({
      where: {
        organizationId: actor.organizationId,
        ...(range ? { createdAt: { gte: range.start, lt: range.end } } : {}),
        ...(open ? { status: { in: ["ordered", "partial"] } } : named ? { status: named } : range ? { status: { not: "cancelled" } } : {}),
      },
      include: { supplier: true, lines: true },
      orderBy: { createdAt: "desc" },
    }),
    getDb().supplier.findMany({ where: { organizationId: actor.organizationId }, orderBy: { name: "asc" } }),
  ]);
  return (
    <section className="grid">
      <div className="row">
        <h1>შესყიდვები</h1>
        <div className="actions">
          <Link className="button" href="/purchases/new">ახალი PO</Link>
        </div>
      </div>
      {range || open || named ? (
        <PeriodNote
          from={range?.from}
          to={range?.to}
          text={open ? "ღია შეკვეთა" : named ? PURCHASE_STATUS_LABEL[named] : undefined}
          clearHref="/purchases"
        />
      ) : null}
      <div className="card">
        <h2>მიმწოდებელი</h2>
        <BoundForm action={createSupplierAction} label="შენახვა">
          <label>სახელი<input name="name" required /></label>
          <label>ქვეყანა<input name="country" defaultValue="GE" /></label>
          <label>ვალუტა<input name="currency" defaultValue="GEL" /></label>
          <label>კონტაქტი<input name="contact" /></label>
        </BoundForm>
        {suppliers.length > 0 ? <p className="muted">{suppliers.map((item) => item.name).join(" · ")}</p> : null}
      </div>
      <RecordList
        storageKey="purchases"
        empty="შესყიდვა ჯერ არ არის."
        columns={[
          { key: "number", header: "ნომერი" },
          { key: "supplier", header: "მიმწოდებელი" },
          { key: "date", header: "თარიღი" },
          { key: "expected", header: "მოსალოდნელი" },
          { key: "lines", header: "ხაზი" },
          { key: "status", header: "სტატუსი" },
          { key: "total", header: "ჯამი" },
        ]}
        rows={orders.map((order) => {
          const status = docStatus("purchase", order.status);
          return {
            id: order.id,
            cells: {
              number: <Link href={`/purchases/${order.id}`}>{order.number}</Link>,
              supplier: order.supplier.name,
              date: docDate(order.createdAt, true),
              expected: docDate(order.expectedOn),
              lines: order.lines.length,
              status: <Badge variant={status.tone}>{status.label}</Badge>,
              total: docMoney(order.lines.reduce((sum, line) => sum.plus(D(line.lineTotal)), D("0")), order.currency),
            },
          };
        })}
      />
    </section>
  );
}
