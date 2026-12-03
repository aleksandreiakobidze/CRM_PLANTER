import type { Actor } from "@/server/auth/permissions";
import { getDb } from "@/server/db";
import { maintenanceQuote } from "@/server/features/maintenance/maintenance-service";
import { docStatus, excursionStatusLabel, RELATIONSHIP } from "@/server/labels";
import { D, Decimal, roundMoney } from "@/server/money";
import { formatDateOnly, tbilisiDateString } from "@/server/time";

export type BoardTone = "light" | "primary" | "warning" | "success" | "error";

export type BoardDoc = {
  id: string;
  href: string;
  title: string;
  meta: string;
  status: string;
  tone: BoardTone;
  amount: Decimal;
};

export type BoardMoney = { label: string; amount: Decimal; over?: boolean };

export type BoardCustomer = {
  id: string;
  name: string;
  href: string;
  status: string;
  tone: BoardTone;
  primary: BoardMoney;
  second?: BoardMoney;
  docs: BoardDoc[];
};

export type BoardGroup = { id: string; label: string; customers: BoardCustomer[] };

export type BoardLine = {
  id: string;
  label: string;
  hint: string;
  primary: BoardMoney;
  second?: BoardMoney;
  customers: BoardCustomer[];
  groups?: BoardGroup[];
};

const EXCLUDED_SALES = ["maintenance_contract", "rental", "greening"];
const OPEN_EXCURSION = new Set(["requested", "confirmed"]);
const OPEN_RENTAL = new Set(["draft", "confirmed", "out", "partially_returned"]);
const GREENING_RANK = ["in_progress", "quoted", "received", "draft", "closed"];

const GREENING: Record<string, { label: string; tone: BoardTone }> = {
  draft: { label: "დრაფტი", tone: "light" },
  quoted: { label: "შეთავაზება", tone: "primary" },
  in_progress: { label: "მიმდინარე", tone: "warning" },
  received: { label: "მიღებული", tone: "success" },
  closed: { label: "დახურული", tone: "light" },
};

const CONTRACT: Record<string, { label: string; tone: BoardTone }> = {
  active: { label: "აქტიური", tone: "success" },
  paused: { label: "შეჩერებული", tone: "warning" },
};

const EXCURSION_TONE: Record<string, BoardTone> = {
  requested: "warning",
  confirmed: "primary",
  completed: "success",
  cancelled: "error",
};

function zero() {
  return D(0);
}

function add(left: Decimal, right: Decimal) {
  return left.plus(right);
}

function total(values: Decimal[]) {
  return roundMoney(values.reduce(add, zero()));
}

function byName(left: { name: string }, right: { name: string }) {
  return left.name.localeCompare(right.name, "ka");
}

function byAmount(left: BoardCustomer, right: BoardCustomer) {
  const money = right.primary.amount.comparedTo(left.primary.amount);
  return money === 0 ? byName(left, right) : money;
}

function buckets<T>(rows: T[], key: (row: T) => string) {
  const map = new Map<string, T[]>();
  for (const row of rows) {
    const id = key(row);
    const list = map.get(id);
    if (list) list.push(row);
    else map.set(id, [row]);
  }
  return map;
}

function newest<T>(rows: T[], time: (row: T) => number) {
  return rows.reduce<T | undefined>((best, row) => {
    if (!best || time(row) > time(best)) return row;
    return best;
  }, undefined);
}

function excursionBadge(status: string): { label: string; tone: BoardTone } {
  return { label: excursionStatusLabel(status), tone: EXCURSION_TONE[status] ?? "light" };
}

function invoiceBadge(status: string, amount: Decimal, paid: Decimal) {
  const settled = status === "posted" && amount.gt(0) && paid.gte(amount);
  return docStatus("invoice", settled ? "paid" : status);
}

function mentionsMaintenance(lines: { description: string }[]) {
  return lines.some((line) => line.description.includes("მოვლა"));
}

function bestGreening(statuses: string[]) {
  return [...statuses].sort((left, right) => {
    const leftRank = GREENING_RANK.indexOf(left);
    const rightRank = GREENING_RANK.indexOf(right);
    return (leftRank < 0 ? 99 : leftRank) - (rightRank < 0 ? 99 : rightRank);
  })[0] ?? "draft";
}

export async function loadProjectBoard(actor: Actor, markChoices: boolean) {
  const db = getDb();
  const organizationId = actor.organizationId;
  const [excursions, rentals, projects, contracts, restaurants, salesInvoices, kits] = await Promise.all([
    db.excursionBooking.findMany({
      where: { organizationId },
      include: { customer: { select: { id: true, name: true, mergedIntoId: true } } },
      orderBy: { startsAt: "desc" },
    }),
    db.rentalBooking.findMany({
      where: { organizationId },
      include: { customer: { select: { id: true, name: true, mergedIntoId: true } } },
      orderBy: { startOn: "desc" },
    }),
    db.greeningProject.findMany({
      where: { organizationId },
      include: { customer: { select: { id: true, name: true, mergedIntoId: true } } },
      orderBy: { createdAt: "desc" },
    }),
    db.maintenanceContract.findMany({
      where: { organizationId, status: { in: ["active", "paused"] } },
      include: {
        customer: { select: { id: true, name: true, mergedIntoId: true } },
        lines: true,
      },
    }),
    db.customer.findMany({
      where: { organizationId, mergedIntoId: null, venueType: "რესტორანი" },
      select: { id: true, name: true, relationshipStatus: true },
      orderBy: { name: "asc" },
    }),
    db.invoice.findMany({
      where: {
        organizationId,
        status: { in: ["posted", "paid"] },
        sourceType: { notIn: EXCLUDED_SALES },
        customer: { venueType: "რესტორანი", mergedIntoId: null },
      },
      include: {
        lines: { select: { description: true } },
        allocations: { select: { amount: true } },
      },
      orderBy: { issuedOn: "desc" },
    }),
    db.invoice.findMany({
      where: { organizationId, campaign: "new_year" },
      include: {
        customer: { select: { id: true, name: true, mergedIntoId: true } },
        allocations: { select: { amount: true } },
      },
      orderBy: { createdAt: "desc" },
    }),
  ]);

  const projectIds = projects.map((project) => project.id);
  const spentRows = projectIds.length
    ? await db.expense.groupBy({
        by: ["sourceId"],
        where: { organizationId, sourceType: "greening", sourceId: { in: projectIds } },
        _sum: { amount: true },
      })
    : [];
  const spent = new Map(spentRows.map((row) => [row.sourceId, D(row._sum.amount ?? 0)]));
  const choices = markChoices
    ? await db.invoice.findMany({
        where: {
          organizationId,
          status: { not: "cancelled" },
          OR: [{ campaign: null }, { campaign: { not: "new_year" } }],
        },
        include: { customer: { select: { name: true } } },
        orderBy: { createdAt: "desc" },
        take: 80,
      })
    : [];

  const lines: BoardLine[] = [
    excursionLine(excursions.filter((row) => !row.customer.mergedIntoId)),
    restaurantLine(restaurants, salesInvoices.filter((row) => !mentionsMaintenance(row.lines))),
    maintenanceLine(contracts.filter((row) => !row.customer.mergedIntoId), restaurants, projects),
    rentalLine(rentals.filter((row) => !row.customer.mergedIntoId)),
    kitLine(kits.filter((row) => !row.customer.mergedIntoId)),
    greeningLine(projects.filter((row) => !row.customer.mergedIntoId), spent),
  ];

  return {
    lines,
    markChoices: choices.map((invoice) => ({
      value: invoice.id,
      label: `${invoice.number ?? "დრაფტი"} · ${invoice.customer.name} · ${D(invoice.total).toFixed(2)} ₾`,
    })),
  };
}

function excursionLine(rows: { id: string; number: string; status: string; startsAt: Date; price: { toString(): string }; customer: { id: string; name: string } }[]): BoardLine {
  const customers = [...buckets(rows, (row) => row.customer.id).values()].map((bookings) => {
    const customer = bookings[0].customer;
    const open = newest(bookings.filter((row) => OPEN_EXCURSION.has(row.status)), (row) => row.startsAt.getTime());
    const recent = newest(bookings, (row) => row.startsAt.getTime()) ?? bookings[0];
    const chosen = open ?? recent;
    const badge = excursionBadge(chosen.status);
    const counted = bookings.filter((row) => row.status !== "cancelled");
    return {
      id: customer.id,
      name: customer.name,
      href: `/crm/customers/${customer.id}`,
      status: badge.label,
      tone: badge.tone,
      primary: { label: "თანხა", amount: total(counted.map((row) => D(row.price))) },
      docs: bookings.map((row) => {
        const item = excursionBadge(row.status);
        return {
          id: row.id,
          href: `/excursions/${row.id}`,
          title: row.number,
          meta: tbilisiDateString(row.startsAt),
          status: item.label,
          tone: item.tone,
          amount: D(row.price),
        };
      }),
    } satisfies BoardCustomer;
  }).sort(byAmount);
  return {
    id: "excursions",
    label: "ექსკურსიები",
    hint: "ჯავშნის ფასი, გაუქმებულის გარეშე",
    primary: { label: "თანხა", amount: total(customers.map((row) => row.primary.amount)) },
    customers,
  };
}

function restaurantLine(
  restaurants: { id: string; name: string; relationshipStatus: string }[],
  invoices: { id: string; number: string | null; customerId: string; status: string; total: { toString(): string }; issuedOn: Date | null; allocations: { amount: { toString(): string } }[] }[],
): BoardLine {
  const byCustomer = buckets(invoices, (row) => row.customerId);
  const customers = restaurants.map((customer) => {
    const rows = byCustomer.get(customer.id) ?? [];
    const relationship = RELATIONSHIP[customer.relationshipStatus] ?? { label: customer.relationshipStatus, tone: "light" as const };
    const paid = rows.map((row) => total(row.allocations.map((item) => D(item.amount))));
    return {
      id: customer.id,
      name: customer.name,
      href: `/crm/customers/${customer.id}`,
      status: relationship.label,
      tone: relationship.tone,
      primary: { label: "დარიცხული", amount: total(rows.map((row) => D(row.total))) },
      second: { label: "მიღებული", amount: total(paid) },
      docs: rows.map((row, index) => {
        const amount = D(row.total);
        const received = paid[index] ?? zero();
        const badge = invoiceBadge(row.status, amount, received);
        return {
          id: row.id,
          href: `/finance/invoices/${row.id}`,
          title: row.number ?? "ინვოისი",
          meta: row.issuedOn ? formatDateOnly(row.issuedOn) : "—",
          status: badge.label,
          tone: badge.tone,
          amount,
        };
      }),
    } satisfies BoardCustomer;
  }).sort(byAmount);
  return {
    id: "restaurants",
    label: "რესტორნებზე გაყიდვები",
    hint: "გატარებული ინვოისი, მოვლისა და გაქირავების გარეშე",
    primary: { label: "დარიცხული", amount: total(customers.map((row) => row.primary.amount)) },
    second: { label: "მიღებული", amount: total(customers.map((row) => row.second?.amount ?? zero())) },
    customers,
  };
}

function maintenanceLine(
  contracts: {
    id: string;
    number: string;
    status: string;
    percent: { toString(): string };
    customer: { id: string; name: string };
    lines: { quantity: { toString(): string }; referenceUnitPrice: { toString(): string }; active: boolean }[];
  }[],
  restaurants: { id: string; name: string }[],
  projects: { customer: { id: string; name: string } }[],
): BoardLine {
  const covered = new Set(contracts.map((row) => row.customer.id));
  const withContract = [...buckets(contracts, (row) => row.customer.id).values()].map((rows) => {
    const customer = rows[0].customer;
    const fees = rows.map((row) => maintenanceQuote(
      row.lines.map((line) => ({ quantity: D(line.quantity), referenceUnitPrice: D(line.referenceUnitPrice), active: line.active })),
      D(row.percent),
    ).fee);
    const active = rows.some((row) => row.status === "active");
    const badge = active ? CONTRACT.active : CONTRACT.paused;
    return {
      id: customer.id,
      name: customer.name,
      href: `/crm/customers/${customer.id}`,
      status: badge.label,
      tone: badge.tone,
      primary: { label: "თვე", amount: total(fees) },
      docs: rows.map((row, index) => {
        const item = CONTRACT[row.status] ?? { label: row.status, tone: "light" as const };
        return {
          id: row.id,
          href: `/maintenance/${row.id}`,
          title: row.number,
          meta: `${D(row.percent).toFixed(0)}%`,
          status: item.label,
          tone: item.tone,
          amount: fees[index] ?? zero(),
        };
      }),
    } satisfies BoardCustomer;
  }).sort(byAmount);

  const candidates = new Map<string, { id: string; name: string }>();
  for (const customer of restaurants) candidates.set(customer.id, customer);
  for (const project of projects) candidates.set(project.customer.id, project.customer);
  const without = [...candidates.values()]
    .filter((customer) => !covered.has(customer.id))
    .sort(byName)
    .map((customer) => ({
      id: customer.id,
      name: customer.name,
      href: `/crm/customers/${customer.id}`,
      status: "არ არის",
      tone: "light" as const,
      primary: { label: "თვე", amount: zero() },
      docs: [],
    }));

  const groups: BoardGroup[] = [
    { id: "yes", label: "არის", customers: withContract },
    { id: "no", label: "არ არის", customers: without },
  ];
  return {
    id: "maintenance",
    label: "მოვლა",
    hint: "თვიური გადასახადი აქტიურ და შეჩერებულ ხელშეკრულებაზე",
    primary: { label: "თვე", amount: total(withContract.map((row) => row.primary.amount)) },
    customers: [],
    groups,
  };
}

function rentalLine(rows: { id: string; number: string; status: string; startOn: Date; endOn: Date; total: { toString(): string }; depositAmount: { toString(): string }; customer: { id: string; name: string } }[]): BoardLine {
  const customers = [...buckets(rows, (row) => row.customer.id).values()].map((bookings) => {
    const customer = bookings[0].customer;
    const open = newest(bookings.filter((row) => OPEN_RENTAL.has(row.status)), (row) => row.startOn.getTime());
    const recent = newest(bookings, (row) => row.startOn.getTime()) ?? bookings[0];
    const chosen = open ?? recent;
    const badge = docStatus("rental", chosen.status);
    const counted = bookings.filter((row) => row.status !== "cancelled");
    return {
      id: customer.id,
      name: customer.name,
      href: `/crm/customers/${customer.id}`,
      status: badge.label,
      tone: badge.tone,
      primary: { label: "თანხა", amount: total(counted.map((row) => D(row.total))) },
      second: { label: "დეპოზიტი", amount: total(counted.map((row) => D(row.depositAmount))) },
      docs: bookings.map((row) => {
        const item = docStatus("rental", row.status);
        return {
          id: row.id,
          href: `/rental/${row.id}`,
          title: row.number,
          meta: `${formatDateOnly(row.startOn)} — ${formatDateOnly(row.endOn)}`,
          status: item.label,
          tone: item.tone,
          amount: D(row.total),
        };
      }),
    } satisfies BoardCustomer;
  }).sort(byAmount);
  return {
    id: "rentals",
    label: "გაქირავება",
    hint: "ჯავშნის თანხა, გაუქმებულის გარეშე",
    primary: { label: "თანხა", amount: total(customers.map((row) => row.primary.amount)) },
    second: { label: "დეპოზიტი", amount: total(customers.map((row) => row.second?.amount ?? zero())) },
    customers,
  };
}

function kitLine(rows: { id: string; number: string | null; status: string; total: { toString(): string }; issuedOn: Date | null; createdAt: Date; allocations: { amount: { toString(): string } }[]; customer: { id: string; name: string } }[]): BoardLine {
  const customers = [...buckets(rows, (row) => row.customer.id).values()].map((invoices) => {
    const customer = invoices[0].customer;
    const recent = newest(invoices.filter((row) => row.status !== "cancelled"), (row) => row.createdAt.getTime()) ?? invoices[0];
    const received = total(recent.allocations.map((row) => D(row.amount)));
    const badge = invoiceBadge(recent.status, D(recent.total), received);
    const counted = invoices.filter((row) => row.status !== "cancelled");
    return {
      id: customer.id,
      name: customer.name,
      href: `/crm/customers/${customer.id}`,
      status: badge.label,
      tone: badge.tone,
      primary: { label: "დარიცხული", amount: total(counted.map((row) => D(row.total))) },
      second: { label: "მიღებული", amount: total(counted.flatMap((row) => row.allocations.map((item) => D(item.amount)))) },
      docs: invoices.map((row) => {
        const amount = D(row.total);
        const paid = total(row.allocations.map((item) => D(item.amount)));
        const item = invoiceBadge(row.status, amount, paid);
        return {
          id: row.id,
          href: `/finance/invoices/${row.id}`,
          title: row.number ?? "დრაფტი",
          meta: row.issuedOn ? formatDateOnly(row.issuedOn) : "დრაფტი",
          status: item.label,
          tone: item.tone,
          amount,
        };
      }),
    } satisfies BoardCustomer;
  }).sort(byAmount);
  return {
    id: "new_year",
    label: "საახალწლო კომპლექტები",
    hint: "ინვოისი, რომელიც კომპლექტად არის მონიშნული",
    primary: { label: "დარიცხული", amount: total(customers.map((row) => row.primary.amount)) },
    second: { label: "მიღებული", amount: total(customers.map((row) => row.second?.amount ?? zero())) },
    customers,
  };
}

function greeningLine(
  rows: { id: string; number: string; status: string; budgetAmount: { toString(): string }; customer: { id: string; name: string } }[],
  spent: Map<string, Decimal>,
): BoardLine {
  const customers = [...buckets(rows, (row) => row.customer.id).values()].map((projects) => {
    const customer = projects[0].customer;
    const status = bestGreening(projects.map((row) => row.status));
    const badge = GREENING[status] ?? { label: status, tone: "light" as const };
    const budget = total(projects.map((row) => D(row.budgetAmount)));
    const actual = total(projects.map((row) => spent.get(row.id) ?? zero()));
    return {
      id: customer.id,
      name: customer.name,
      href: `/crm/customers/${customer.id}`,
      status: badge.label,
      tone: badge.tone,
      primary: { label: "განფასება", amount: budget },
      second: { label: "ფაქტი", amount: actual, over: actual.gt(budget) },
      docs: projects.map((row) => {
        const item = GREENING[row.status] ?? { label: row.status, tone: "light" as const };
        return {
          id: row.id,
          href: `/projects/${row.id}`,
          title: row.number,
          meta: item.label,
          status: item.label,
          tone: item.tone,
          amount: D(row.budgetAmount),
        };
      }),
    } satisfies BoardCustomer;
  }).sort(byAmount);
  const budget = total(customers.map((row) => row.primary.amount));
  const actual = total(customers.map((row) => row.second?.amount ?? zero()));
  return {
    id: "greening",
    label: "გამწვანება",
    hint: "კლიენტის პროექტი, განფასება და ფაქტი",
    primary: { label: "განფასება", amount: budget },
    second: { label: "ფაქტი", amount: actual, over: actual.gt(budget) },
    customers,
  };
}

export function customerCount(line: BoardLine) {
  if (line.groups) return line.groups.reduce((count, group) => count + group.customers.length, 0);
  return line.customers.length;
}
