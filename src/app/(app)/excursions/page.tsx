import Link from "next/link";
import { PeriodNote } from "@/components/period-note";
import { RecordList } from "@/components/record-list";
import { getActor } from "@/server/auth/session";
import { getDb } from "@/server/db";
import { EXCURSION_STATUSES } from "@/server/features/reports/excursion-report";
import { listRange } from "@/server/features/reports/report-kit";
import { excursionStatusLabel, PHOTO_ALLOWED_SHORT, photoAllowedLabel } from "@/server/labels";
import { D, moneyText } from "@/server/money";

export default async function ExcursionsPage({ searchParams }: { searchParams: Promise<{ from?: string; to?: string; status?: string }> }) {
  const actor = await getActor();
  const params = await searchParams;
  const range = listRange(params);
  const status = params.status && (EXCURSION_STATUSES as readonly string[]).includes(params.status) ? params.status : "";
  const bookings = await getDb().excursionBooking.findMany({
    where: {
      organizationId: actor.organizationId,
      ...(range ? { startsAt: { gte: range.start, lt: range.end } } : {}),
      ...(status ? { status } : {}),
    },
    include: { customer: true, program: true },
    orderBy: { startsAt: "desc" },
  });
  return (
    <section className="grid">
      <div className="row">
        <h1>ექსკურსიები</h1>
        <div className="actions">
          <Link className="button secondary" href="/export/excursions">Excel</Link>
          <Link className="button" href="/excursions/new">ჯავშანი</Link>
        </div>
      </div>
      <p>სტანდარტული ფანჯარია 10:00–17:00, თბილისის დროით.</p>
      {range || status ? (
        <PeriodNote from={range?.from} to={range?.to} text={status ? excursionStatusLabel(status) : undefined} clearHref="/excursions" />
      ) : null}
      <RecordList
        storageKey="excursion-bookings"
        empty="ჯგუფი ჯერ არ არის."
        columns={[
          { key: "number", header: "ნომერი" },
          { key: "customer", header: "კლიენტი" },
          { key: "note", header: "შენიშვნა" },
          { key: "price", header: "ფასი" },
          { key: "photo", header: PHOTO_ALLOWED_SHORT },
          { key: "status", header: "სტატუსი" },
        ]}
        rows={bookings.map((booking) => ({
          id: booking.id,
          cells: {
            number: <Link href={`/excursions/${booking.id}`}>{booking.number}</Link>,
            customer: booking.customer.name,
            note: booking.note.trim() || booking.program?.nameKa || "",
            price: D(booking.price).gt(0) ? `${moneyText(D(booking.price))} ₾` : "",
            photo: photoAllowedLabel(booking.photoAllowed),
            status: excursionStatusLabel(booking.status),
          },
        }))}
      />
    </section>
  );
}
