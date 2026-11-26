import { formatInTimeZone } from "date-fns-tz";
import { MonthCalendar, type CalendarChip, type CalendarDay } from "@/components/month-calendar";
import { getActor } from "@/server/auth/session";
import { getDb } from "@/server/db";
import { excursionStatusLabel, photoAllowedLabel } from "@/server/labels";
import { addDaysIso, BUSINESS_TIME_ZONE, formatDateOnly, monthKey, parseDateOnly, periodBounds, tbilisiDateString, zonedDateTime } from "@/server/time";

const TASK_STATUS: Record<string, string> = { open: "გასაკეთებელი", doing: "მიმდინარე", done: "შესრულებული" };
const RENTAL_STATUS: Record<string, string> = { confirmed: "დადასტურებული", out: "გაცემული", returned: "დაბრუნებული", draft: "დრაფტი" };

function dotted(iso: string) {
  return `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}`;
}

function taskChip(task: {
  id: string;
  title: string;
  description: string | null;
  status: string;
  dueOn: Date | null;
  customer: { id: string; name: string } | null;
  assignments: { status: string; user: { name: string } }[];
  attachments: { id: string; fileName: string }[];
}, today: string): CalendarChip {
  const due = task.dueOn ? formatDateOnly(task.dueOn) : "";
  const late = Boolean(due && due < today);
  const people = task.assignments.map((item) => `${item.user.name}${item.status === "done" ? " · შესრულებული" : ""}`).join(", ");
  return {
    id: task.id,
    kind: "task",
    label: task.title,
    title: task.title,
    late,
    details: [
      { label: "სტატუსი", value: TASK_STATUS[task.status] ?? task.status },
      { label: "ვადა", value: due ? (late ? `${dotted(due)} · ვადაგადაცილებული` : dotted(due)) : "ვადის გარეშე" },
      { label: "კლიენტი", value: task.customer?.name ?? "კლიენტის გარეშე" },
      ...(people ? [{ label: "შემსრულებელი", value: people }] : []),
      ...(task.description?.trim() ? [{ label: "აღწერა", value: task.description.trim() }] : []),
    ],
    files: task.attachments.map((file) => ({ id: file.id, name: file.fileName })),
    href: `/work/${task.id}`,
    hrefLabel: "დავალების გახსნა",
  };
}

const MONTHS = ["იანვარი", "თებერვალი", "მარტი", "აპრილი", "მაისი", "ივნისი", "ივლისი", "აგვისტო", "სექტემბერი", "ოქტომბერი", "ნოემბერი", "დეკემბერი"];

function shiftMonth(month: string, delta: number) {
  const [year, monthNumber] = month.split("-").map(Number);
  const date = new Date(Date.UTC(year, monthNumber - 1 + delta, 1));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
}

function monthCells(month: string) {
  const { start, end } = periodBounds(month);
  const weekday = parseDateOnly(start).getUTCDay();
  const mondayOffset = weekday === 0 ? 6 : weekday - 1;
  const cells: string[] = [];
  let cursor = addDaysIso(start, -mondayOffset);
  do {
    cells.push(cursor);
    cursor = addDaysIso(cursor, 1);
  } while (cursor <= end || cells.length % 7 !== 0);
  return cells;
}

export default async function CalendarPage({ searchParams }: { searchParams: Promise<{ month?: string }> }) {
  const actor = await getActor();
  const params = await searchParams;
  const current = monthKey();
  const month = params.month && /^\d{4}-\d{2}$/.test(params.month) ? params.month : current;
  const cells = monthCells(month);
  const from = cells[0];
  const to = cells[cells.length - 1];
  const today = tbilisiDateString();
  const [tasks, rentals, excursions] = await Promise.all([
    getDb().task.findMany({
      where: {
        organizationId: actor.organizationId,
        status: { notIn: ["done", "cancelled"] },
        OR: [{ dueOn: null }, { dueOn: { gte: parseDateOnly(from), lte: parseDateOnly(to) } }],
      },
      include: { customer: true, assignments: { include: { user: true } }, attachments: true },
      orderBy: { createdAt: "asc" },
    }),
    getDb().rentalBooking.findMany({
      where: {
        organizationId: actor.organizationId,
        startOn: { lte: parseDateOnly(to) },
        endOn: { gte: parseDateOnly(from) },
      },
      include: { customer: true },
      orderBy: { startOn: "asc" },
    }),
    getDb().excursionBooking.findMany({
      where: {
        organizationId: actor.organizationId,
        status: { not: "cancelled" },
        startsAt: { gte: zonedDateTime(from, "00:00"), lt: zonedDateTime(addDaysIso(to, 1), "00:00") },
      },
      include: { customer: true, program: true },
      orderBy: { startsAt: "asc" },
    }),
  ]);
  const days: CalendarDay[] = cells.map((iso, index) => {
    const weekStart = index % 7 === 0;
    const chips: CalendarChip[] = [
      ...rentals.filter((booking) => formatDateOnly(booking.startOn) <= iso && iso <= formatDateOnly(booking.endOn)).map((booking): CalendarChip => {
        const startIso = formatDateOnly(booking.startOn);
        const endIso = formatDateOnly(booking.endOn);
        const first = iso === startIso;
        const last = iso === endIso;
        return {
          id: booking.id,
          kind: "rental",
          label: booking.customer.name,
          title: booking.number,
          span: first && last ? "single" : first ? "start" : last ? "end" : "mid",
          showLabel: first || weekStart,
          details: [
            { label: "კლიენტი", value: booking.customer.name },
            { label: "პერიოდი", value: `${dotted(startIso)} – ${dotted(endIso)} · ${booking.billingDays} დღე` },
            { label: "თანხა", value: `${booking.total.toString()} ₾` },
            { label: "დეპოზიტი", value: `${booking.depositAmount.toString()} ₾` },
            { label: "სტატუსი", value: RENTAL_STATUS[booking.status] ?? booking.status },
          ],
          href: `/rental/${booking.id}`,
          hrefLabel: "ჯავშნის გახსნა",
        };
      }),
      ...excursions.filter((booking) => formatInTimeZone(booking.startsAt, BUSINESS_TIME_ZONE, "yyyy-MM-dd") === iso).map((booking): CalendarChip => {
        const start = formatInTimeZone(booking.startsAt, BUSINESS_TIME_ZONE, "HH:mm");
        const end = formatInTimeZone(booking.endsAt, BUSINESS_TIME_ZONE, "HH:mm");
        return {
          id: booking.id,
          kind: "excursion",
          label: booking.customer.name,
          title: booking.number,
          time: start,
          movable: booking.status !== "completed",
          details: [
            { label: "კლიენტი", value: booking.customer.name },
            { label: "დრო", value: `${start}–${end}` },
            { label: "პროგრამა", value: booking.note.trim() || booking.program?.nameKa || "ექსკურსია" },
            { label: "ბავშვები", value: String(booking.plannedChildren) },
            { label: "ფოტო", value: photoAllowedLabel(booking.photoAllowed) },
            { label: "სტატუსი", value: excursionStatusLabel(booking.status) },
          ],
          href: `/excursions/${booking.id}`,
          hrefLabel: "ჯავშნის გახსნა",
        };
      }),
      ...tasks.filter((task) => task.dueOn && formatDateOnly(task.dueOn) === iso).map((task) => taskChip(task, today)),
    ];
    return { iso, inMonth: iso.startsWith(month), chips };
  });
  const unscheduled: CalendarChip[] = tasks.filter((task) => !task.dueOn).map((task) => taskChip(task, today));
  const [year, monthNumber] = month.split("-").map(Number);
  return (
    <section className="grid">
      <MonthCalendar
        title={`${MONTHS[monthNumber - 1]} ${year}`}
        nav={{ prev: `/calendar?month=${shiftMonth(month, -1)}`, today: `/calendar?month=${current}`, next: `/calendar?month=${shiftMonth(month, 1)}`, isCurrent: month === current }}
        today={today}
        days={days}
        unscheduled={unscheduled}
      />
    </section>
  );
}
