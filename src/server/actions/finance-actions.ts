"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getActor } from "@/server/auth/session";
import { requirePermission } from "@/server/auth/permissions";
import { importPlanterFinancials } from "@/server/features/finance/import-planter-financials";

export async function importPlanterFinancialsAction() {
  const actor = await getActor();
  requirePermission(actor, "finance.write");
  await importPlanterFinancials(actor.organizationId, actor.userId);
  revalidatePath("/finance/invoices");
  revalidatePath("/reports/sales");
  revalidatePath("/reports/stock");
  redirect("/finance/invoices?sheet=1");
}
