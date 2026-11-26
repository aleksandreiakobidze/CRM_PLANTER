import Link from "next/link";
import { ReportNav, REPORTS } from "@/components/report-view";
import { ReportsBoard } from "@/components/reports-board";
import { getActor } from "@/server/auth/session";
import { opsDashboard } from "@/server/features/reports/ops-reports";
import { reportPeriod } from "@/server/features/reports/report-kit";
import { periodBounds } from "@/server/time";

export default async function ReportsPage({ searchParams }: { searchParams: Promise<{ month?: string; from?: string; to?: string }> }) {
  const actor = await getActor();
  const params = await searchParams;
  const legacy = !params.from && !params.to && params.month && /^\d{4}-\d{2}$/.test(params.month) ? periodBounds(params.month) : null;
  const period = reportPeriod(legacy ? { from: legacy.start, to: legacy.end } : params);
  const data = await opsDashboard(actor, period.from, period.to);
  return (
    <section className="grid doc">
      <ReportNav active="/reports" />
      <ReportsBoard
        from={period.from}
        to={period.to}
        showSales={data.showSales}
        sales={data.sales}
        overdue={data.overdue}
        aging={data.aging}
        openPoCount={data.openPoCount}
        batchCount={data.batchCount}
        deliveryStopCount={data.deliveryStopCount}
      />
      <h2 className="report-hub-title">დეტალური რეპორტები</h2>
      <div className="report-hub">
        {REPORTS.map((report) => (
          <Link key={report.href} className="card" href={`${report.href}?from=${period.from}&to=${period.to}`}>
            <strong>{report.label}</strong>
            <span>{report.hint}</span>
          </Link>
        ))}
      </div>
    </section>
  );
}
