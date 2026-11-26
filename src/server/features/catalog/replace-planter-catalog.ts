import { nextInternalCode } from "@/server/features/catalog/internal-code";
import { getDb } from "@/server/db";

export const CATALOG_SHEET_ACTION = "catalog.sheet";

type Size = { label: string; price: string };
type Plant = { code: string; name: string; sizes: Size[] };

const PLANTS: Plant[] = [
  { code: "A_001", name: "ქლოროფიტუმი", sizes: [{ label: "10-20", price: "29" }, { label: "20-30", price: "49" }, { label: "30-50", price: "69" }] },
  { code: "B_001", name: "სანსევიერია", sizes: [{ label: "5-15", price: "29" }, { label: "15-30", price: "39" }, { label: "30-40", price: "49" }] },
  { code: "C_001", name: "სპათიფილუმი", sizes: [{ label: "30-40", price: "49" }, { label: "40-50", price: "69" }] },
  { code: "D_001", name: "ეპიპრემნუმი", sizes: [{ label: "10-20", price: "29" }, { label: "20-50", price: "49" }, { label: "50-150", price: "69" }] },
  { code: "E_001", name: "კალათეა", sizes: [{ label: "40", price: "69" }] },
  { code: "F_001", name: "კროტონი", sizes: [{ label: "40-50", price: "79" }, { label: "50-60", price: "99" }] },
  { code: "G_001", name: "იუკა", sizes: [{ label: "40-50", price: "69" }, { label: "50-60", price: "89" }] },
  { code: "H_001", name: "მონსტერა", sizes: [{ label: "60-70", price: "99" }] },
  { code: "I_001", name: "ფიკუსი ალი", sizes: [{ label: "100", price: "99" }, { label: "150", price: "249" }] },
  { code: "J_001", name: "იუკა", sizes: [{ label: "80", price: "179" }] },
  { code: "K_001", name: "სტრელიცია", sizes: [{ label: "100", price: "239" }] },
  { code: "L_001", name: "კორდილინა", sizes: [{ label: "30", price: "69" }] },
  { code: "M_001", name: "ფიკუსი ელასტიკა", sizes: [{ label: "100", price: "99" }] },
  { code: "N_001", name: "ზამიოკულკასი", sizes: [{ label: "30-50", price: "99" }, { label: "50-70", price: "139" }] },
  { code: "O_001", name: "კროტონი მწვანე", sizes: [{ label: "40-50", price: "79" }, { label: "50-60", price: "99" }] },
];

function skuOf(code: string, label: string) {
  return `${code}-${label}`;
}

function heightOf(label: string) {
  return label.split("-")[0];
}

export async function replacePlanterCatalog(organizationId: string, actorId: string | null) {
  return getDb().$transaction(async (tx) => {
    const already = await tx.auditLog.findFirst({
      where: { organizationId, action: CATALOG_SHEET_ACTION },
      select: { id: true },
    });
    if (!already) {
      await tx.productVariant.updateMany({ where: { organizationId }, data: { active: false } });
      await tx.product.updateMany({ where: { organizationId }, data: { active: false } });
    }
    const retail = await tx.priceList.findUnique({
      where: { organizationId_code: { organizationId, code: "retail" } },
    });
    let count = 0;
    for (const plant of PLANTS) {
      const imageUrl = `/catalog/${plant.code}.png`;
      let productId: string | null = null;
      for (const size of plant.sizes) {
        const sku = skuOf(plant.code, size.label);
        const nameKa = `${plant.name} · ${size.label} სმ`;
        const price = `${size.price}.0000`;
        const heightCm = `${heightOf(size.label)}.00`;
        const existing = await tx.productVariant.findUnique({
          where: { organizationId_sku: { organizationId, sku } },
        });
        let variantId: string;
        if (existing) {
          productId = existing.productId;
          variantId = existing.id;
          await tx.productVariant.update({
            where: { id: existing.id },
            data: { nameKa, listPrice: price, heightCm, active: true, sellable: true },
          });
        } else {
          if (!productId) {
            const sibling = await tx.productVariant.findFirst({
              where: { organizationId, sku: { startsWith: `${plant.code}-` } },
              select: { productId: true },
            });
            productId = sibling?.productId ?? null;
          }
          if (!productId) {
            const created = await tx.product.create({
              data: { organizationId, category: "plant", nameKa: plant.name, imageUrl, active: true },
            });
            productId = created.id;
          }
          const created = await tx.productVariant.create({
            data: {
              organizationId,
              productId,
              sku,
              internalCode: await nextInternalCode(tx, organizationId, "variant"),
              nameKa,
              listPrice: price,
              heightCm,
              active: true,
              sellable: true,
            },
          });
          variantId = created.id;
        }
        if (retail) {
          const entry = await tx.priceListEntry.findFirst({ where: { priceListId: retail.id, variantId } });
          if (entry) {
            await tx.priceListEntry.update({ where: { id: entry.id }, data: { unitPrice: price } });
          } else {
            await tx.priceListEntry.create({
              data: { priceListId: retail.id, variantId, unitPrice: price, minQty: "1.000" },
            });
          }
        }
        count += 1;
      }
      if (productId) {
        await tx.product.update({
          where: { id: productId },
          data: { nameKa: plant.name, imageUrl, active: true, category: "plant" },
        });
      }
    }
    if (!already) {
      await tx.auditLog.create({
        data: {
          organizationId,
          actorId,
          action: CATALOG_SHEET_ACTION,
          entityType: "catalog",
          entityId: organizationId,
          reason: "planter sheet",
        },
      });
    }
    return { variants: count, deactivated: !already };
  }, { timeout: 60_000, maxWait: 10_000 });
}

export async function catalogSheetApplied(organizationId: string) {
  const row = await getDb().auditLog.findFirst({
    where: { organizationId, action: CATALOG_SHEET_ACTION },
    select: { id: true },
  });
  return Boolean(row);
}
