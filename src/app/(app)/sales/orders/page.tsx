import Link from "next/link";
import { PeriodNote } from "@/components/period-note";
import { RecordList } from "@/components/record-list";
import { getActor } from "@/server/auth/session";
import { getDb } from "@/server/db";
import { listRange } from "@/server/features/reports/report-kit";
import { orderStatusLabel } from "@/server/labels";
import { D } from "@/server/money";
import { formatDateOnly, parseDateOnly } from "@/server/time";

export default async function OrdersPage({ searchParams }: { searchParams: Promise<{ from?: string; to?: string; fulfilled?: string }> }) {
  const actor = await getActor();
  const params = await searchParams;
  const range = listRange(params);
  const fulfilled = params.fulfilled === "1";
  const orders = await getDb().salesOrder.findMany({
    where: {
      organizationId: actor.organizationId,
      ...(range && fulfilled
        ? { fulfillments: { some: { fulfilledAt: { gte: parseDateOnly(range.from), lt: new Date(parseDateOnly(range.to).getTime() + 86_400_000) } } } }
        : {}),
      ...(range && !fulfilled ? { orderedOn: { gte: parseDateOnly(range.from), lte: parseDateOnly(range.to) } } : {}),
    },
    include: { customer: true, lines: true },
    orderBy: [{ orderedOn: "desc" }, { createdAt: "desc" }],
  });
  return (
    <section className="grid">
      <div className="row">
        <h1>შეკვეთები</h1>
        <div className="actions">
          <Link className="button" href="/sales/orders/new">ახალი შეკვეთა</Link>
        </div>
      </div>
      {range ? <PeriodNote from={range.from} to={range.to} text={fulfilled ? "მიწოდებული შეკვეთა" : undefined} clearHref="/sales/orders" /> : null}
      <RecordList
        storageKey="orders"
        empty="შეკვეთა ჯერ არ არის."
        columns={[
          { key: "number", header: "ნომერი" },
          { key: "date", header: "თარიღი" },
          { key: "customer", header: "კლიენტი" },
          { key: "status", header: "სტატუსი" },
          { key: "total", header: "ჯამი" },
        ]}
        rows={orders.map((order) => ({
          id: order.id,
          cells: {
            number: <Link href={`/sales/orders/${order.id}`}>{order.number}</Link>,
            date: formatDateOnly(order.orderedOn),
            customer: order.customer.name,
            status: orderStatusLabel(order.status),
            total: `${order.lines.reduce((sum, line) => sum.plus(D(line.lineTotal)), D(0)).toFixed(2)} ₾`,
          },
        }))}
      />
    </section>
  );
}
