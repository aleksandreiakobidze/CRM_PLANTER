import Link from "next/link";
import { BoundForm } from "@/components/bound-form";
import { ComboBox } from "@/components/combo-box";
import { PeriodNote } from "@/components/period-note";
import { RecordList } from "@/components/record-list";
import { variantLabel } from "@/lib/variant-label";
import { createAssetAction } from "@/server/actions/work-actions";
import { getActor } from "@/server/auth/session";
import { getDb } from "@/server/db";
import { listRange } from "@/server/features/reports/report-kit";
import { parseDateOnly } from "@/server/time";

export default async function RentalPage({ searchParams }: { searchParams: Promise<{ from?: string; to?: string }> }) {
  const actor = await getActor();
  const range = listRange(await searchParams);
  const [assets, bookings, variants] = await Promise.all([
    getDb().rentalAsset.findMany({ where: { organizationId: actor.organizationId }, include: { variant: true } }),
    getDb().rentalBooking.findMany({
      where: {
        organizationId: actor.organizationId,
        ...(range ? { startOn: { lte: parseDateOnly(range.to) }, endOn: { gte: parseDateOnly(range.from) } } : {}),
      },
      include: { customer: true },
      orderBy: { startOn: "asc" },
    }),
    getDb().productVariant.findMany({ where: { organizationId: actor.organizationId } }),
  ]);
  return (
    <section className="grid">
      <div className="row">
        <h1>გაქირავება</h1>
        <div className="actions">
          <Link className="button secondary" href="/export/rental">Excel</Link>
          <Link className="button" href="/rental/new">ჯავშანი</Link>
        </div>
      </div>
      {range ? <PeriodNote from={range.from} to={range.to} text="პერიოდს გადამკვეთი ჯავშანი" clearHref="/rental" /> : null}
      <div className="card">
        <h2>ფონდში გადაყვანა</h2>
        <BoundForm action={createAssetAction} label="შექმნა">
          <label>ვარიანტი<ComboBox name="variantId" required options={variants.map((variant) => ({ value: variant.id, label: variantLabel(variant) }))} /></label>
          <label>კოდი<input name="code" placeholder="ცარიელი — გამოიყენება შიდა კოდი (RA-XXXXXX)" /></label>
        </BoundForm>
      </div>
      <RecordList
        storageKey="rental-assets"
        empty="გასაქირავებელი მცენარე ჯერ არ არის."
        columns={[{ key: "internal", header: "შიდა კოდი" }, { key: "code", header: "კოდი" }, { key: "status", header: "სტატუსი" }, { key: "sku", header: "პროდუქტი" }]}
        rows={assets.map((asset) => ({ id: asset.id, cells: { internal: asset.internalCode ?? "—", code: asset.code, status: asset.status, sku: variantLabel(asset.variant) } }))}
      />
      <RecordList
        storageKey="rental-bookings"
        empty="ჯავშანი ჯერ არ არის."
        columns={[
          { key: "number", header: "ჯავშანი" },
          { key: "customer", header: "კლიენტი" },
          { key: "days", header: "დღეები" },
          { key: "total", header: "ჯამი" },
          { key: "deposit", header: "დეპოზიტი" },
        ]}
        rows={bookings.map((booking) => ({
          id: booking.id,
          cells: {
            number: <Link href={`/rental/${booking.id}`}>{booking.number}</Link>,
            customer: booking.customer.name,
            days: booking.billingDays,
            total: booking.total.toString(),
            deposit: booking.depositAmount.toString(),
          },
        }))}
      />
    </section>
  );
}
