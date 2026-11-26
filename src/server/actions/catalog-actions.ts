"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getActor } from "@/server/auth/session";
import { requirePermission } from "@/server/auth/permissions";
import { replacePlanterCatalog } from "@/server/features/catalog/replace-planter-catalog";

export async function replacePlanterCatalogAction() {
  const actor = await getActor();
  requirePermission(actor, "catalog.write");
  await replacePlanterCatalog(actor.organizationId, actor.userId);
  revalidatePath("/products");
  redirect("/products?sheet=1");
}
