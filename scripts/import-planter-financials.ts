import "dotenv/config";
import { getDb } from "@/server/db";
import { importPlanterFinancials } from "@/server/features/finance/import-planter-financials";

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
    const result = await importPlanterFinancials(org.id, null);
    console.log(`${org.name}: already=${result.already} invoices=${result.invoices} payments=${result.payments} stock=${result.stockLines} receivable=${result.receivable}`);
  }
}

void main()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error(error);
    process.exit(1);
  });
