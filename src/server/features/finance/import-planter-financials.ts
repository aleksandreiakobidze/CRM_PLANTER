import type { Prisma } from "@/generated/prisma/client";
import type { Actor } from "@/server/auth/permissions";
import { getDb, type Tx } from "@/server/db";
import { BusinessError } from "@/server/errors";
import type { InvoiceSnapshot } from "@/server/features/finance/invoice-service";
import { postOpeningStockTx } from "@/server/features/inventory/stock-service";
import { D, Decimal, roundMoney, roundPrice } from "@/server/money";
import { parseDateOnly, zonedDateTime } from "@/server/time";

export const FINANCE_SHEET_ACTION = "finance.sheet";

const OPENING_AT = zonedDateTime("2026-10-31", "12:00");
const EXPECTED_RECEIVABLE = "3802.64";

type Kind = "company" | "person";
type CustomerKey = "wine" | "g2" | "bedebe" | "evacho" | "esarji" | "alte" | "messi" | "nikoloz" | "pos";
type LineIn = { description: string; quantity: string; gross: string };

type CustomerIn = { key: CustomerKey; name: string; kind: Kind };
type InvoiceIn = {
  key: string;
  customer: CustomerKey;
  number: string;
  issuedOn: string;
  gross: string;
  vat: string;
  sourceType: string;
  sourceId: string;
  fiscalNote: string;
  lines: LineIn[];
};
type PaymentIn = { key: string; customer: CustomerKey; invoice: string; amount: string; paidOn: string; reference: string };
type ContractIn = {
  number: string;
  customer: CustomerKey;
  percent: string;
  fullPrice: string;
  note: string;
  amendment?: { effectiveOn: string; percent: string; note: string };
};
type StockIn = { sku: string; quantity: string; unitCost: string };

const CUSTOMERS: CustomerIn[] = [
  { key: "wine", name: "ღვინის გასტრონომია", kind: "company" },
  { key: "g2", name: "2-ჯი ივენთს", kind: "company" },
  { key: "bedebe", name: "ბედებე ვინთერ", kind: "company" },
  { key: "evacho", name: "ევაჩო / მიორა", kind: "company" },
  { key: "esarji", name: "ესარჯი ინვესტმენტს", kind: "company" },
  { key: "alte", name: "ალტე უნივერსიტეტი", kind: "company" },
  { key: "messi", name: "მესი 2022", kind: "company" },
  { key: "nikoloz", name: "დენტოშვილი ნიკოლოზი", kind: "person" },
  { key: "pos", name: "საცალო POS", kind: "company" },
];

const INVOICES: InvoiceIn[] = [
  {
    key: "wine-plants",
    customer: "wine",
    number: "PL_01",
    issuedOn: "2026-10-18",
    gross: "6069.70",
    vat: "0.00",
    sourceType: "sheet",
    sourceId: "PL_01",
    fiscalNote: "მცენარეების მიწოდება PL_01. RS-ის ა/ფ ამ სტრიქონზე ფურცელში არ არის.",
    lines: [{ description: "მცენარეები PL_01", quantity: "1", gross: "6069.70" }],
  },
  {
    key: "wine-care",
    customer: "wine",
    number: "ეა-87 1163101",
    issuedOn: "2026-11-04",
    gross: "867.10",
    vat: "132.27",
    sourceType: "rs",
    sourceId: "367057590",
    fiscalNote: "RS ა/ფ 367057590, სერია ეა-87 1163101. ოქტომბრის მოვლა. ეს ამონაბეჭდი RS-ის დედანს არ ცვლის.",
    lines: [{ description: "ოქტომბრის მოვლა", quantity: "1", gross: "867.10" }],
  },
  {
    key: "g2-plants",
    customer: "g2",
    number: "1016738843",
    issuedOn: "2026-10-23",
    gross: "2617.20",
    vat: "0.00",
    sourceType: "waybill",
    sourceId: "1016738843",
    fiscalNote: "ზედნადები 1016738843, მცენარეთა მიწოდება PL_02. დღგ ფურცელში არ არის მითითებული. გადახდა არ ჩანს, დავალიანება სრული თანხაა.",
    lines: [{ description: "მცენარეები PL_02, ზედნადები 1016738843", quantity: "1", gross: "2617.20" }],
  },
  {
    key: "g2-care",
    customer: "g2",
    number: "ეა-87 1163185",
    issuedOn: "2026-11-04",
    gross: "218.10",
    vat: "33.27",
    sourceType: "rs",
    sourceId: "367057711",
    fiscalNote: "RS ა/ფ 367057711, სერია ეა-87 1163185. ოქტომბრის მოვლა. ეს ამონაბეჭდი RS-ის დედანს არ ცვლის.",
    lines: [{ description: "ოქტომბრის მოვლა", quantity: "1", gross: "218.10" }],
  },
  {
    key: "bedebe-plants",
    customer: "bedebe",
    number: "1015615194",
    issuedOn: "2026-10-19",
    gross: "696.80",
    vat: "0.00",
    sourceType: "waybill",
    sourceId: "1015615194",
    fiscalNote: "ზედნადები 1015615194. დღგ ფურცელში არ არის მითითებული.",
    lines: [{ description: "მცენარეები, ზედნადები 1015615194", quantity: "1", gross: "696.80" }],
  },
  {
    key: "bedebe-care",
    customer: "bedebe",
    number: "ეა-87 1163271",
    issuedOn: "2026-11-04",
    gross: "99.54",
    vat: "15.18",
    sourceType: "rs",
    sourceId: "367057780",
    fiscalNote: "RS ა/ფ 367057780, სერია ეა-87 1163271. ოქტომბრის მოვლა. ეს ამონაბეჭდი RS-ის დედანს არ ცვლის.",
    lines: [{ description: "ოქტომბრის მოვლა", quantity: "1", gross: "99.54" }],
  },
  {
    key: "evacho-care",
    customer: "evacho",
    number: "ეა-87 1163314",
    issuedOn: "2026-11-04",
    gross: "341.70",
    vat: "52.12",
    sourceType: "rs",
    sourceId: "367057853",
    fiscalNote: "RS ა/ფ 367057853, სერია ეა-87 1163314. ოქტომბრის მოვლა. ეს ამონაბეჭდი RS-ის დედანს არ ცვლის.",
    lines: [{ description: "ოქტომბრის მოვლა", quantity: "1", gross: "341.70" }],
  },
  {
    key: "esarji-rent",
    customer: "esarji",
    number: "ეა-86 9978596",
    issuedOn: "2026-10-20",
    gross: "1372.00",
    vat: "209.29",
    sourceType: "rs",
    sourceId: "365623633",
    fiscalNote: "RS ა/ფ 365623633, სერია ეა-86 9978596. ქირა. გაუქმებული ზედნადები 1014943735 არ შედის. ეს ამონაბეჭდი RS-ის დედანს არ ცვლის.",
    lines: [{ description: "მცენარის ქირა", quantity: "1", gross: "1372.00" }],
  },
  {
    key: "alte-plants",
    customer: "alte",
    number: "1015620061",
    issuedOn: "2026-10-19",
    gross: "45.00",
    vat: "0.00",
    sourceType: "waybill",
    sourceId: "1015620061",
    fiscalNote: "ზედნადები 1015620061, სანსევიერია. დღგ ფურცელში არ არის მითითებული.",
    lines: [{ description: "სანსევიერია, ზედნადები 1015620061", quantity: "1", gross: "45.00" }],
  },
  {
    key: "messi-plants",
    customer: "messi",
    number: "ეა-87 2369084",
    issuedOn: "2026-11-19",
    gross: "1375.00",
    vat: "63.31",
    sourceType: "rs",
    sourceId: "368357301",
    fiscalNote: "RS ა/ფ 368357301, სერია ეა-87 2369084, ზედნადები 1023158755. ეს ამონაბეჭდი RS-ის დედანს არ ცვლის.",
    lines: [
      { description: "ევონიმუსი, 24 × 40 ლარი", quantity: "24", gross: "960.00" },
      { description: "გადარგვა, 24 ცალი", quantity: "24", gross: "415.00" },
    ],
  },
  {
    key: "messi-ficus",
    customer: "messi",
    number: "ეა-01",
    issuedOn: "2026-11-26",
    gross: "260.00",
    vat: "0.00",
    sourceType: "rs",
    sourceId: "368728577",
    fiscalNote: "RS ა/ფ 368728577, სერია ეა-01, ზედნადები 1024736891. ორი ფიკუსი × 130. ეს ამონაბეჭდი RS-ის დედანს არ ცვლის.",
    lines: [{ description: "ფიკუსი, 2 × 130 ლარი", quantity: "2", gross: "260.00" }],
  },
  {
    key: "retail-a43",
    customer: "nikoloz",
    number: "A43",
    issuedOn: "2026-11-16",
    gross: "145.00",
    vat: "0.00",
    sourceType: "sheet",
    sourceId: "A43",
    fiscalNote: "საცალო გაყიდვა, ბანკის რიგი A43. კონკრეტული მცენარე ფურცელში არ წერია.",
    lines: [{ description: "საცალო გაყიდვა", quantity: "1", gross: "145.00" }],
  },
  {
    key: "pos-b41",
    customer: "pos",
    number: "POS-B41",
    issuedOn: "2026-11-03",
    gross: "14.77",
    vat: "0.00",
    sourceType: "sheet",
    sourceId: "B41",
    fiscalNote: "POS ტერმინალის წმინდა ჩარიცხვა, რიგი B41. კონკრეტულ ჩეკზე გასანაწილებელი არ არის.",
    lines: [{ description: "POS ტერმინალი", quantity: "1", gross: "14.77" }],
  },
  {
    key: "pos-a36",
    customer: "pos",
    number: "POS-A36",
    issuedOn: "2026-11-07",
    gross: "67.33",
    vat: "0.00",
    sourceType: "sheet",
    sourceId: "A36",
    fiscalNote: "POS ტერმინალის წმინდა ჩარიცხვა, რიგი A36. კონკრეტულ ჩეკზე გასანაწილებელი არ არის.",
    lines: [{ description: "POS ტერმინალი", quantity: "1", gross: "67.33" }],
  },
  {
    key: "pos-b50",
    customer: "pos",
    number: "POS-B50",
    issuedOn: "2026-11-10",
    gross: "77.42",
    vat: "0.00",
    sourceType: "sheet",
    sourceId: "B50",
    fiscalNote: "POS ტერმინალის წმინდა ჩარიცხვა, რიგი B50. კონკრეტულ ჩეკზე გასანაწილებელი არ არის.",
    lines: [{ description: "POS ტერმინალი", quantity: "1", gross: "77.42" }],
  },
];

const PAYMENTS: PaymentIn[] = [
  { key: "B28", customer: "wine", invoice: "wine-plants", amount: "3000.00", paidOn: "2026-10-18", reference: "B28" },
  { key: "B60", customer: "wine", invoice: "wine-plants", amount: "3069.00", paidOn: "2026-11-26", reference: "B60" },
  { key: "A19", customer: "bedebe", invoice: "bedebe-plants", amount: "696.80", paidOn: "2026-10-20", reference: "A19" },
  { key: "A32", customer: "evacho", invoice: "evacho-care", amount: "341.70", paidOn: "2026-11-04", reference: "A32" },
  { key: "A20", customer: "esarji", invoice: "esarji-rent", amount: "1372.00", paidOn: "2026-10-22", reference: "A20" },
  { key: "A18", customer: "alte", invoice: "alte-plants", amount: "45.00", paidOn: "2026-10-20", reference: "A18" },
  { key: "A45", customer: "messi", invoice: "messi-plants", amount: "1375.00", paidOn: "2026-11-19", reference: "A45" },
  { key: "A48", customer: "messi", invoice: "messi-ficus", amount: "260.00", paidOn: "2026-11-26", reference: "A48" },
  { key: "A43", customer: "nikoloz", invoice: "retail-a43", amount: "145.00", paidOn: "2026-11-16", reference: "A43" },
  { key: "B41", customer: "pos", invoice: "pos-b41", amount: "14.77", paidOn: "2026-11-03", reference: "B41" },
  { key: "A36", customer: "pos", invoice: "pos-a36", amount: "67.33", paidOn: "2026-11-07", reference: "A36" },
  { key: "B50", customer: "pos", invoice: "pos-b50", amount: "77.42", paidOn: "2026-11-10", reference: "B50" },
];

const CONTRACTS: ContractIn[] = [
  { number: "PL_01", customer: "wine", percent: "10.00", fullPrice: "8671.0000", note: "მცენარეები. 10% სრული ფასიდან." },
  {
    number: "PL_02",
    customer: "g2",
    percent: "5.00",
    fullPrice: "4362.0000",
    note: "მცენარეები. პირველი 6 თვე 5%, 01.04.2027-დან 10%.",
    amendment: { effectiveOn: "2027-04-01", percent: "10.00", note: "01.04.2027-დან თვეში 436.20" },
  },
  { number: "PL_03", customer: "bedebe", percent: "10.00", fullPrice: "995.4300", note: "მცენარეები. 10% სრული ფასიდან." },
  { number: "PL_04", customer: "evacho", percent: "15.00", fullPrice: "2087.0000", note: "მცენარეები. 15% სრული ფასიდან, დამატებით ფიქსირებული 28.65." },
];

const STOCK: StockIn[] = [
  { sku: "A_001-10-20", quantity: "15", unitCost: "28.4000" },
  { sku: "A_001-20-30", quantity: "232", unitCost: "28.4000" },
  { sku: "A_001-30-50", quantity: "58", unitCost: "28.4000" },
  { sku: "B_001-5-15", quantity: "42", unitCost: "15.0000" },
  { sku: "B_001-15-30", quantity: "437", unitCost: "15.0000" },
  { sku: "B_001-30-40", quantity: "1", unitCost: "15.0000" },
  { sku: "C_001-30-40", quantity: "32", unitCost: "23.4000" },
  { sku: "C_001-40-50", quantity: "20", unitCost: "23.4000" },
  { sku: "D_001-20-50", quantity: "43", unitCost: "21.0000" },
  { sku: "D_001-50-150", quantity: "95", unitCost: "21.0000" },
  { sku: "E_001-40", quantity: "3", unitCost: "17.5000" },
  { sku: "F_001-40-50", quantity: "7", unitCost: "29.9000" },
  { sku: "G_001-40-50", quantity: "14", unitCost: "20.0000" },
  { sku: "H_001-60-70", quantity: "10", unitCost: "37.5000" },
  { sku: "I_001-100", quantity: "7", unitCost: "85.0000" },
  { sku: "I_001-150", quantity: "13", unitCost: "85.0000" },
  { sku: "K_001-100", quantity: "7", unitCost: "85.0000" },
  { sku: "L_001-30", quantity: "51", unitCost: "25.0000" },
  { sku: "M_001-100", quantity: "20", unitCost: "34.9000" },
  { sku: "N_001-30-50", quantity: "16", unitCost: "39.9000" },
  { sku: "N_001-50-70", quantity: "9", unitCost: "54.9000" },
  { sku: "O_001-50-60", quantity: "10", unitCost: "29.9000" },
];

function money(value: string) {
  return roundMoney(D(value)).toFixed(2);
}

function pricedLines(invoice: InvoiceIn) {
  const grosses = invoice.lines.map((line) => roundMoney(D(line.gross)));
  const grossSum = grosses.reduce((sum, gross) => sum.plus(gross), D(0));
  const taxTotal = roundMoney(D(invoice.vat));
  if (!grossSum.eq(roundMoney(D(invoice.gross)))) {
    throw new BusinessError(`${invoice.number}: ხაზების ჯამი თანხას არ ემთხვევა`, "validation");
  }
  let assigned = D(0);
  const lines = invoice.lines.map((line, index) => {
    const tax = index === invoice.lines.length - 1 ? roundMoney(taxTotal.minus(assigned)) : roundMoney(taxTotal.mul(grosses[index]).div(grossSum));
    assigned = assigned.plus(tax);
    const lineTotal = roundMoney(grosses[index].minus(tax));
    const quantity = D(line.quantity);
    return {
      description: line.description,
      quantity: quantity.toFixed(3),
      unitPrice: roundPrice(lineTotal.div(quantity)).toFixed(4),
      taxAmount: tax.toFixed(2),
      lineTotal: lineTotal.toFixed(2),
    };
  });
  const subtotal = roundMoney(lines.reduce((sum, line) => sum.plus(D(line.lineTotal)), D(0)));
  const total = roundMoney(subtotal.plus(taxTotal));
  if (!total.eq(roundMoney(D(invoice.gross)))) {
    throw new BusinessError(`${invoice.number}: დღგ-ის გაყოფა ჯამს არ იძლევა`, "validation");
  }
  return { lines, subtotal, taxTotal, total };
}

function snapshotOf(
  organization: {
    name: string;
    legalName: string | null;
    identificationCode: string | null;
    address: string | null;
    bankName: string | null;
    iban: string | null;
    directorName: string | null;
    taxMode: string;
  },
  customerName: string,
  invoice: InvoiceIn,
  priced: ReturnType<typeof pricedLines>,
): InvoiceSnapshot {
  return {
    seller: {
      name: organization.name,
      legalName: organization.legalName,
      identificationCode: organization.identificationCode,
      address: organization.address,
      bankName: organization.bankName,
      iban: organization.iban,
      directorName: organization.directorName,
    },
    buyer: { name: customerName, legalName: null, identificationCode: null, address: null, directorName: null },
    currency: "GEL",
    lines: priced.lines.map((line) => ({
      description: line.description,
      quantity: line.quantity,
      unitPrice: line.unitPrice,
      discountAmount: "0.00",
      taxAmount: line.taxAmount,
      lineTotal: line.lineTotal,
    })),
    subtotal: priced.subtotal.toFixed(2),
    taxTotal: priced.taxTotal.toFixed(2),
    adjustment: "0.00",
    total: priced.total.toFixed(2),
    issuedOn: invoice.issuedOn,
    taxMode: organization.taxMode,
    fiscalNote: invoice.fiscalNote,
  };
}

async function ensureCustomer(tx: Tx, organizationId: string, input: CustomerIn) {
  const existing = await tx.customer.findFirst({
    where: { organizationId, name: input.name, mergedIntoId: null },
    select: { id: true },
  });
  if (existing) return existing.id;
  const created = await tx.customer.create({
    data: { organizationId, kind: input.kind, name: input.name },
    select: { id: true },
  });
  return created.id;
}

export async function financeSheetApplied(organizationId: string) {
  const row = await getDb().auditLog.findFirst({
    where: { organizationId, action: FINANCE_SHEET_ACTION },
    select: { id: true },
  });
  return Boolean(row);
}

export async function importPlanterFinancials(organizationId: string, actorId: string | null) {
  return getDb().$transaction(async (tx) => {
    const already = await tx.auditLog.findFirst({
      where: { organizationId, action: FINANCE_SHEET_ACTION },
      select: { id: true },
    });
    if (already) return { already: true, invoices: 0, payments: 0, stockLines: 0, receivable: EXPECTED_RECEIVABLE };

    const organization = await tx.organization.findUniqueOrThrow({ where: { id: organizationId } });
    const customers = new Map<CustomerKey, string>();
    for (const customer of CUSTOMERS) {
      customers.set(customer.key, await ensureCustomer(tx, organizationId, customer));
    }

    const invoiceIds = new Map<string, string>();
    let invoiceCount = 0;
    for (const invoice of INVOICES) {
      const postingKey = `fin:inv:${invoice.key}`;
      const existing = await tx.invoice.findUnique({ where: { postingKey }, select: { id: true } });
      if (existing) {
        invoiceIds.set(invoice.key, existing.id);
        continue;
      }
      const customerId = customers.get(invoice.customer);
      if (!customerId) throw new BusinessError("კლიენტი ვერ მოიძებნა", "not_found");
      const priced = pricedLines(invoice);
      const issued = parseDateOnly(invoice.issuedOn);
      const created = await tx.invoice.create({
        data: {
          organizationId,
          number: invoice.number,
          customerId,
          status: "posted",
          currency: "GEL",
          subtotal: priced.subtotal.toFixed(2),
          taxTotal: priced.taxTotal.toFixed(2),
          total: priced.total.toFixed(2),
          issuedOn: issued,
          dueOn: issued,
          postingKey,
          snapshot: snapshotOf(organization, CUSTOMERS.find((item) => item.key === invoice.customer)?.name ?? "", invoice, priced) as Prisma.InputJsonValue,
          sourceType: invoice.sourceType,
          sourceId: invoice.sourceId,
          lines: {
            create: priced.lines.map((line, index) => ({
              description: line.description,
              quantity: line.quantity,
              unitPrice: line.unitPrice,
              discountAmount: "0.00",
              taxAmount: line.taxAmount,
              lineTotal: line.lineTotal,
              sort: index,
            })),
          },
        },
        select: { id: true },
      });
      invoiceIds.set(invoice.key, created.id);
      invoiceCount += 1;
    }

    let paymentCount = 0;
    for (const payment of PAYMENTS) {
      const postingKey = `fin:pay:${payment.key}`;
      const existing = await tx.payment.findUnique({ where: { postingKey }, select: { id: true } });
      if (existing) continue;
      const customerId = customers.get(payment.customer);
      const invoiceId = invoiceIds.get(payment.invoice);
      if (!customerId || !invoiceId) throw new BusinessError("გადახდის დოკუმენტი ვერ მოიძებნა", "not_found");
      await tx.payment.create({
        data: {
          organizationId,
          customerId,
          kind: "payment",
          amount: money(payment.amount),
          method: "bank",
          paidOn: parseDateOnly(payment.paidOn),
          reference: payment.reference,
          postingKey,
          actorId,
          allocations: {
            create: { invoiceId, amount: money(payment.amount), postingKey: `${postingKey}:${invoiceId}` },
          },
        },
      });
      paymentCount += 1;
    }

    for (const contract of CONTRACTS) {
      const customerId = customers.get(contract.customer);
      if (!customerId) throw new BusinessError("ხელშეკრულების კლიენტი ვერ მოიძებნა", "not_found");
      const existing = await tx.maintenanceContract.findUnique({
        where: { organizationId_number: { organizationId, number: contract.number } },
        select: { id: true },
      });
      const contractId = existing
        ? existing.id
        : (
            await tx.maintenanceContract.create({
              data: {
                organizationId,
                customerId,
                number: contract.number,
                status: "active",
                percent: contract.percent,
                startOn: parseDateOnly("2026-10-01"),
                endOn: parseDateOnly("2027-09-30"),
                lines: {
                  create: { description: contract.note, quantity: "1.000", referenceUnitPrice: contract.fullPrice },
                },
              },
              include: { lines: true },
            })
          ).id;
      if (!existing) {
        const line = await tx.contractPlantLine.findFirst({ where: { contractId }, select: { id: true, description: true, quantity: true, referenceUnitPrice: true } });
        if (line) {
          await tx.customerPlant.create({
            data: {
              organizationId,
              contractId,
              contractLineId: line.id,
              description: line.description,
              quantity: line.quantity,
              ownership: "customer",
              referenceUnitPrice: line.referenceUnitPrice,
            },
          });
        }
      }
      if (contract.amendment) {
        const effectiveOn = parseDateOnly(contract.amendment.effectiveOn);
        const amendment = await tx.contractAmendment.findFirst({
          where: { contractId, effectiveOn, note: contract.amendment.note },
          select: { id: true },
        });
        if (!amendment) {
          await tx.contractAmendment.create({
            data: { contractId, effectiveOn, percent: contract.amendment.percent, note: contract.amendment.note },
          });
        }
      }
    }

    const location = await tx.location.findUnique({
      where: { organizationId_code: { organizationId, code: "warehouse" } },
      select: { id: true },
    });
    if (!location) throw new BusinessError("საწყობი ვერ მოიძებნა", "not_found");
    const actor: Actor = { userId: actorId ?? "", organizationId, email: "", permissions: new Set() };
    let stockLines = 0;
    for (const line of STOCK) {
      const variant = await tx.productVariant.findUnique({
        where: { organizationId_sku: { organizationId, sku: line.sku } },
        select: { id: true },
      });
      if (!variant) throw new BusinessError(`ვარიანტი ვერ მოიძებნა: ${line.sku}`, "not_found");
      const postingKey = `fin:stock:${line.sku}`;
      await postOpeningStockTx(tx, actor, {
        variantId: variant.id,
        locationId: location.id,
        quantity: D(line.quantity),
        unitCost: D(line.unitCost),
        postingKey,
        sourceId: "finance.sheet",
        reason: "ნაშთი 31.10.2026, ფინანსური ფურცელი",
      });
      await tx.stockMovement.update({ where: { postingKey }, data: { occurredAt: OPENING_AT } });
      stockLines += 1;
    }

    const posted = await tx.invoice.findMany({
      where: { id: { in: [...invoiceIds.values()] } },
      include: { allocations: true },
    });
    const receivable = roundMoney(
      posted.reduce((sum, invoice) => {
        const allocated = invoice.allocations.reduce((part, row) => part.plus(D(row.amount)), new Decimal(0));
        return sum.plus(D(invoice.total).minus(allocated));
      }, new Decimal(0)),
    );
    if (receivable.toFixed(2) !== EXPECTED_RECEIVABLE) {
      throw new BusinessError(`დავალიანება ${receivable.toFixed(2)} გამოვიდა, მოსალოდნელი იყო ${EXPECTED_RECEIVABLE}`, "invalid_amount");
    }

    await tx.auditLog.create({
      data: {
        organizationId,
        actorId,
        action: FINANCE_SHEET_ACTION,
        entityType: "finance",
        entityId: organizationId,
        reason: "planter financials",
      },
    });
    return { already: false, invoices: invoiceCount, payments: paymentCount, stockLines, receivable: receivable.toFixed(2) };
  }, { timeout: 60_000, maxWait: 10_000 });
}
