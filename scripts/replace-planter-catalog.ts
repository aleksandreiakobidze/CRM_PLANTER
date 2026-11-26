import "dotenv/config";
import { getDb } from "@/server/db";
import { replacePlanterCatalog } from "@/server/features/catalog/replace-planter-catalog";

async function main() {
  const orgs = await getDb().organization.findMany({
    where: { isDemo: false },
    select: { id: true, name: true },
  });
  if (orgs.length === 0) {
    console.log("No non-demo organization");
    return;
  }
  for (const org of orgs) {
    const result = await replacePlanterCatalog(org.id, null);
    console.log(`${org.name}: ${result.variants} variants, deactivated=${result.deactivated}`);
  }
}

void main()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error(error);
    process.exit(1);
  });
