import type { Actor } from "@/server/auth/permissions";
import { requirePermission } from "@/server/auth/permissions";
import { audit } from "@/server/audit";
import { getDb } from "@/server/db";
import { BusinessError, isUniqueViolation } from "@/server/errors";
import { createMaintenanceContract } from "@/server/features/maintenance/maintenance-service";
import { D, Decimal, roundMoney } from "@/server/money";
import { nextNumber } from "@/server/numbers";
import { withTx } from "@/server/tx";

const LINE_KINDS = new Set(["material", "labor", "transport"]);

export type ProjectLineInput = { kind: string; description: string; quantity?: string; amount: string };

export function parseProjectLines(raw: string): ProjectLineInput[] {
  let rows: unknown;
  try {
    rows = JSON.parse(raw || "[]");
  } catch {
    throw new BusinessError("ხაზები არასწორია", "validation");
  }
  if (!Array.isArray(rows)) throw new BusinessError("ხაზები არასწორია", "validation");
  return rows.flatMap((row) => {
    if (!row || typeof row !== "object") return [];
    const source = row as Record<string, unknown>;
    const description = String(source.description ?? "").trim();
    const amount = String(source.amount ?? "").trim();
    if (!description && !amount) return [];
    return [{
      kind: String(source.kind ?? "material"),
      description,
      quantity: String(source.quantity ?? "1"),
      amount: amount || "0",
    }];
  });
}

function userDecimal(value: string | undefined, fallback: string) {
  const text = value?.trim().replace(",", ".") || fallback;
  try {
    const amount = new Decimal(text);
    if (!amount.isFinite()) throw new Error("bad");
    return amount;
  } catch {
    throw new BusinessError("თანხა ან რაოდენობა არასწორია", "validation");
  }
}

function pricedLines(lines: ProjectLineInput[]) {
  return lines.map((line, index) => {
    if (!LINE_KINDS.has(line.kind)) throw new BusinessError("ხაზის ტიპი უცნობია", "validation");
    const amount = roundMoney(userDecimal(line.amount, "0"));
    const quantity = userDecimal(line.quantity, "1");
    if (amount.lt(0) || quantity.lt(0)) throw new BusinessError("თანხა და რაოდენობა უარყოფითი ვერ იქნება", "validation");
    return {
      kind: line.kind,
      description: line.description.trim() || line.kind,
      quantity: quantity.toFixed(3),
      amount: amount.toFixed(2),
      sort: index,
    };
  });
}

export async function createGreeningProject(
  actor: Actor,
  input: {
    customerId: string;
    siteNotes?: string;
    lightNotes?: string;
    postingKey: string;
    lines: ProjectLineInput[];
  },
) {
  requirePermission(actor, "sales.write");
  if (input.lines.length === 0) throw new BusinessError("პროექტს სჭირდება ერთი ხაზი მაინც", "validation");
  try {
    return await withTx(async (tx) => {
      const existing = await tx.greeningProject.findUnique({ where: { postingKey: input.postingKey } });
      if (existing) return existing;
      const customer = await tx.customer.findFirst({
        where: { id: input.customerId, organizationId: actor.organizationId },
      });
      if (!customer) throw new BusinessError("კლიენტი ვერ მოიძებნა", "not_found");
      const lines = pricedLines(input.lines).map(({ sort: _sort, ...line }) => line);
      const budget = roundMoney(lines.reduce((sum, line) => sum.plus(D(line.amount)), new Decimal(0)));
      const number = await nextNumber(tx, actor.organizationId, "greening", "GP");
      const project = await tx.greeningProject.create({
        data: {
          organizationId: actor.organizationId,
          customerId: customer.id,
          number,
          siteNotes: input.siteNotes?.trim() || null,
          lightNotes: input.lightNotes?.trim() || null,
          budgetAmount: budget.toFixed(2),
          postingKey: input.postingKey,
          lines: { create: lines },
        },
        include: { lines: true, customer: true },
      });
      await audit(tx, actor, "project.create", "greening_project", project.id);
      return project;
    });
  } catch (error) {
    if (!isUniqueViolation(error)) throw error;
    const existing = await getDb().greeningProject.findUnique({ where: { postingKey: input.postingKey } });
    if (!existing) throw error;
    return existing;
  }
}

export async function setProjectStatus(actor: Actor, projectId: string, status: "draft" | "quoted" | "in_progress" | "received" | "closed") {
  requirePermission(actor, "sales.write");
  const project = await getDb().greeningProject.findFirst({
    where: { id: projectId, organizationId: actor.organizationId },
  });
  if (!project) throw new BusinessError("პროექტი ვერ მოიძებნა", "not_found");
  return getDb().greeningProject.update({ where: { id: project.id }, data: { status } });
}

export async function recordProjectExpense(actor: Actor, input: { projectId: string; category: string; amount: string; postingKey: string }) {
  requirePermission(actor, "finance.write");
  const amount = roundMoney(D(input.amount));
  if (amount.lte(0)) throw new BusinessError("თანხა ნულზე მეტი უნდა იყოს", "validation");
  try {
    return await withTx(async (tx) => {
      const existing = await tx.expense.findUnique({ where: { postingKey: input.postingKey } });
      if (existing) return existing;
      const project = await tx.greeningProject.findFirst({
        where: { id: input.projectId, organizationId: actor.organizationId },
      });
      if (!project) throw new BusinessError("პროექტი ვერ მოიძებნა", "not_found");
      return tx.expense.create({
        data: {
          organizationId: actor.organizationId,
          category: input.category.trim() || "greening",
          amount: amount.toFixed(2),
          sourceType: "greening",
          sourceId: project.id,
          postingKey: input.postingKey,
        },
      });
    });
  } catch (error) {
    if (!isUniqueViolation(error)) throw error;
    const existing = await getDb().expense.findUnique({ where: { postingKey: input.postingKey } });
    if (!existing) throw error;
    return existing;
  }
}

export async function projectActual(organizationId: string, projectId: string) {
  const rows = await getDb().expense.findMany({
    where: { organizationId, sourceType: "greening", sourceId: projectId },
  });
  return roundMoney(rows.reduce((sum, row) => sum.plus(D(row.amount)), new Decimal(0)));
}

export async function createMaintenanceFromProject(
  actor: Actor,
  input: { projectId: string; startOn: string; percent?: string },
) {
  requirePermission(actor, "maintenance.write");
  const project = await getDb().greeningProject.findFirst({
    where: { id: input.projectId, organizationId: actor.organizationId },
    include: { lines: true, customer: true },
  });
  if (!project) throw new BusinessError("პროექტი ვერ მოიძებნა", "not_found");
  if (project.status !== "received") throw new BusinessError("მოვლა მხოლოდ მიღებული პროექტიდან იქმნება", "invalid_state");
  const materials = project.lines.filter((line) => line.kind === "material");
  if (materials.length === 0) throw new BusinessError("მასალის ხაზი არ არის", "validation");
  return createMaintenanceContract(actor, {
    customerId: project.customerId,
    startOn: input.startOn,
    percent: input.percent,
    lines: materials.map((line) => ({
      description: line.description,
      quantity: line.quantity.toString(),
      referenceUnitPrice: D(line.amount).div(D(line.quantity) || 1).toFixed(4),
    })),
  });
}

export async function createProjectIdea(
  actor: Actor,
  input: { title: string; note?: string; customerId?: string; postingKey?: string; lines: ProjectLineInput[] },
) {
  requirePermission(actor, "sales.write");
  const title = input.title.trim();
  if (!title) throw new BusinessError("იდეას სათაური სჭირდება", "validation");
  const lines = pricedLines(input.lines);
  const postingKey = input.postingKey?.trim() || null;
  try {
    return await withTx(async (tx) => {
      if (postingKey) {
        const existing = await tx.projectIdea.findUnique({ where: { postingKey } });
        if (existing) return existing;
      }
      const customerId = input.customerId?.trim() || null;
      if (customerId) {
        const customer = await tx.customer.findFirst({ where: { id: customerId, organizationId: actor.organizationId } });
        if (!customer) throw new BusinessError("კლიენტი ვერ მოიძებნა", "not_found");
      }
      const idea = await tx.projectIdea.create({
        data: {
          organizationId: actor.organizationId,
          customerId,
          title,
          note: input.note?.trim() || null,
          createdById: actor.userId,
          postingKey,
          lines: { create: lines },
        },
        include: { lines: true },
      });
      await audit(tx, actor, "idea.create", "project_idea", idea.id);
      return idea;
    });
  } catch (error) {
    if (!isUniqueViolation(error) || !postingKey) throw error;
    const existing = await getDb().projectIdea.findUnique({ where: { postingKey } });
    if (!existing) throw error;
    return existing;
  }
}

export async function updateProjectIdea(
  actor: Actor,
  input: { ideaId: string; title: string; note?: string; customerId?: string; lines: ProjectLineInput[] },
) {
  requirePermission(actor, "sales.write");
  const title = input.title.trim();
  if (!title) throw new BusinessError("იდეას სათაური სჭირდება", "validation");
  const lines = pricedLines(input.lines);
  const customerId = input.customerId?.trim() || null;
  return withTx(async (tx) => {
    const idea = await tx.projectIdea.findFirst({
      where: { id: input.ideaId, organizationId: actor.organizationId },
    });
    if (!idea) throw new BusinessError("იდეა ვერ მოიძებნა", "not_found");
    if (idea.status !== "open" || idea.projectId) throw new BusinessError("იდეა უკვე პროექტია", "invalid_state");
    if (customerId) {
      const customer = await tx.customer.findFirst({ where: { id: customerId, organizationId: actor.organizationId } });
      if (!customer) throw new BusinessError("კლიენტი ვერ მოიძებნა", "not_found");
    }
    await tx.projectIdeaLine.deleteMany({ where: { ideaId: idea.id } });
    const updated = await tx.projectIdea.update({
      where: { id: idea.id },
      data: {
        title,
        note: input.note?.trim() || null,
        customerId,
        lines: { create: lines },
      },
      include: { lines: true },
    });
    await audit(tx, actor, "idea.update", "project_idea", idea.id);
    return updated;
  });
}

export async function promoteProjectIdea(actor: Actor, input: { ideaId: string; customerId?: string }) {
  requirePermission(actor, "sales.write");
  const idea = await getDb().projectIdea.findFirst({
    where: { id: input.ideaId, organizationId: actor.organizationId },
    include: { lines: { orderBy: { sort: "asc" } } },
  });
  if (!idea) throw new BusinessError("იდეა ვერ მოიძებნა", "not_found");
  if (idea.projectId) {
    const linked = await getDb().greeningProject.findFirst({
      where: { id: idea.projectId, organizationId: actor.organizationId },
    });
    if (linked) return linked;
  }
  if (idea.lines.length === 0) throw new BusinessError("პროექტს სჭირდება ერთი ხაზი მაინც", "validation");
  const customerId = input.customerId?.trim() || idea.customerId || "";
  const project = await createGreeningProject(actor, {
    customerId,
    siteNotes: idea.note ?? undefined,
    postingKey: `idea:${idea.id}`,
    lines: idea.lines.map((line) => ({
      kind: line.kind,
      description: line.description,
      quantity: line.quantity.toString(),
      amount: line.amount.toString(),
    })),
  });
  await getDb().projectIdea.update({
    where: { id: idea.id },
    data: { status: "promoted", projectId: project.id, customerId: project.customerId },
  });
  return project;
}
