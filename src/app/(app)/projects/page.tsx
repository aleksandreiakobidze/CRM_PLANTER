import Link from "next/link";
import { ChevronDown } from "@/components/icons";
import { BoundForm } from "@/components/bound-form";
import { ComboBox } from "@/components/combo-box";
import { ProjectLineEditor } from "@/components/project-line-editor";
import { Badge } from "@/components/ui/badge";
import { customerOption } from "@/lib/customer-option";
import { createIdeaAction, promoteIdeaAction } from "@/server/actions/ops-actions";
import { can } from "@/server/auth/permissions";
import { getActor } from "@/server/auth/session";
import { getDb } from "@/server/db";
import { D, moneyPrint } from "@/server/money";

const STATUS: Record<string, { label: string; tone: "light" | "primary" | "warning" | "success" }> = {
  draft: { label: "დრაფტი", tone: "light" },
  quoted: { label: "შეთავაზება", tone: "primary" },
  in_progress: { label: "მიმდინარე", tone: "warning" },
  received: { label: "მიღებული", tone: "success" },
  closed: { label: "დახურული", tone: "light" },
};

const VIEWS = [
  { id: "active", label: "მიმდინარე" },
  { id: "quoted", label: "შეთავაზება" },
  { id: "received", label: "მიღებული" },
  { id: "closed", label: "დახურული" },
  { id: "all", label: "ყველა" },
  { id: "ideas", label: "იდეები" },
] as const;

const KINDS = [
  ["material", "მასალა"],
  ["labor", "სამუშაო"],
  ["transport", "ტრანსპორტი"],
] as const;

type ViewId = (typeof VIEWS)[number]["id"];

type Line = { kind: string; description: string; quantity: { toString(): string }; amount: { toString(): string } };

function viewOf(value: string | undefined): ViewId {
  return VIEWS.some((view) => view.id === value) ? (value as ViewId) : "active";
}

function href(view: ViewId) {
  return view === "active" ? "/projects" : `/projects?view=${view}`;
}

function qty(value: { toString(): string }) {
  const [whole, fraction = ""] = value.toString().split(".");
  const trimmed = fraction.replace(/0+$/, "");
  return trimmed ? `${whole}.${trimmed}` : whole;
}

function money(value: { toString(): string }) {
  return `${moneyPrint(value)} ₾`;
}

function ScopeLines({ lines }: { lines: Line[] }) {
  const known = new Set<string>(KINDS.map(([kind]) => kind));
  const groups = [
    ...KINDS.map(([kind, label]) => ({ kind, label, rows: lines.filter((line) => line.kind === kind) })),
    { kind: "other", label: "სხვა", rows: lines.filter((line) => !known.has(line.kind)) },
  ].filter((group) => group.rows.length > 0);
  const total = lines.reduce((sum, line) => sum.plus(D(line.amount)), D(0));
  if (groups.length === 0) return <p className="muted">ხაზი ჯერ არ არის.</p>;
  return (
    <div className="project-scope">
      {groups.map((group) => {
        const subtotal = group.rows.reduce((sum, line) => sum.plus(D(line.amount)), D(0));
        return (
          <section key={group.kind}>
            <div className="project-scope-head">
              <h3>{group.label}</h3>
              <strong>{money(subtotal)}</strong>
            </div>
            <table>
              <tbody>
                {group.rows.map((line, index) => (
                  <tr key={`${line.description}-${index}`}>
                    <td>{line.description}</td>
                    <td>{qty(line.quantity)}</td>
                    <td>{money(line.amount)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        );
      })}
      <p className="project-total">სულ {money(total)}</p>
    </div>
  );
}

export default async function ProjectsPage({ searchParams }: { searchParams: Promise<{ view?: string }> }) {
  const actor = await getActor();
  const params = await searchParams;
  const view = viewOf(params.view);
  const write = can(actor, "sales.write");
  const db = getDb();
  const [projects, ideas, customers] = await Promise.all([
    db.greeningProject.findMany({
      where: { organizationId: actor.organizationId },
      include: { customer: true, lines: true },
      orderBy: { createdAt: "desc" },
    }),
    db.projectIdea.findMany({
      where: { organizationId: actor.organizationId, status: "open" },
      include: { customer: true, lines: { orderBy: { sort: "asc" } } },
      orderBy: { createdAt: "desc" },
    }),
    write
      ? db.customer.findMany({
          where: { organizationId: actor.organizationId, mergedIntoId: null },
          orderBy: { name: "asc" },
          select: { id: true, name: true, identificationCode: true, phone: true },
        })
      : Promise.resolve([]),
  ]);
  const ids = projects.map((project) => project.id);
  const spentRows = ids.length
    ? await db.expense.groupBy({
        by: ["sourceId"],
        where: { organizationId: actor.organizationId, sourceType: "greening", sourceId: { in: ids } },
        _sum: { amount: true },
      })
    : [];
  const spent = new Map(spentRows.map((row) => [row.sourceId, D(row._sum.amount ?? 0)]));
  const open = projects.filter((project) => project.status === "quoted" || project.status === "in_progress");
  const openBudget = open.reduce((sum, project) => sum.plus(D(project.budgetAmount)), D(0));
  const openActual = open.reduce((sum, project) => sum.plus(spent.get(project.id) ?? D(0)), D(0));
  const shown = projects.filter((project) => {
    if (view === "all" || view === "ideas") return view === "all";
    if (view === "active") return project.status === "in_progress";
    return project.status === view;
  });
  const counts: Record<ViewId, number> = {
    active: projects.filter((project) => project.status === "in_progress").length,
    quoted: projects.filter((project) => project.status === "quoted").length,
    received: projects.filter((project) => project.status === "received").length,
    closed: projects.filter((project) => project.status === "closed").length,
    all: projects.length,
    ideas: ideas.length,
  };
  const customerChoices = customers.map(customerOption);

  return (
    <section className="grid">
      <div className="row">
        <div className="page-head">
          <h1>პროექტები</h1>
          <p>ღია სამუშაო: შეთავაზება და მიმდინარე.</p>
        </div>
        {write ? (
          <div className="actions">
            <Link className="button" href="/projects/new">ახალი პროექტი</Link>
          </div>
        ) : null}
      </div>
      <div className="metrics">
        <article className="card metric"><h2>ღია</h2><p>{open.length}</p><small>შეთავაზება და მიმდინარე</small></article>
        <article className="card metric"><h2>განფასება</h2><p>{money(openBudget)}</p><small>ღია პროექტების ჯამი</small></article>
        <article className="card metric"><h2>ფაქტი</h2><p>{money(openActual)}</p><small>დაფიქსირებული ხარჯი</small></article>
        <article className="card metric"><h2>სხვაობა</h2><p>{money(openBudget.minus(openActual))}</p><small>განფასება მინუს ფაქტი</small></article>
      </div>
      <nav className="doc-tabs" aria-label="პროექტების ხედი">
        {VIEWS.map((item) => (
          <Link key={item.id} href={href(item.id)} aria-current={view === item.id ? "page" : undefined}>
            {item.label}
            <span>{counts[item.id]}</span>
          </Link>
        ))}
      </nav>
      {view === "ideas" ? (
        <>
          {write ? (
            <div className="card">
              <h2>ახალი იდეა</h2>
              <BoundForm action={createIdeaAction} label="შენახვა">
                <input type="hidden" name="postingKey" value={crypto.randomUUID()} />
                <label>სათაური<input name="title" required /></label>
                <label>კლიენტი
                  <ComboBox name="customerId" options={[{ value: "", label: "კლიენტის გარეშე" }, ...customerChoices]} />
                </label>
                <label>შენიშვნა<textarea name="note" /></label>
                <ProjectLineEditor />
              </BoundForm>
            </div>
          ) : null}
          {ideas.length === 0 ? (write ? null : <p className="card">იდეა ჯერ არ არის.</p>) : ideas.map((idea) => {
            const total = idea.lines.reduce((sum, line) => sum.plus(D(line.amount)), D(0));
            return (
              <details key={idea.id} className="project-item">
                <summary className="project-summary">
                  <span className="project-who">
                    <strong>{idea.title}</strong>
                    <small>{idea.customer?.name ?? "კლიენტის გარეშე"}</small>
                  </span>
                  <Badge>იდეა</Badge>
                  <span className="project-figure"><small>განფასება</small><strong>{money(total)}</strong></span>
                  <ChevronDown className="project-chev" size={18} />
                </summary>
                <div className="project-body">
                  {idea.note ? <p>{idea.note}</p> : null}
                  <ScopeLines lines={idea.lines} />
                  {write && idea.lines.length > 0 ? (
                    <BoundForm action={promoteIdeaAction} label="პროექტად ქცევა">
                      <input type="hidden" name="ideaId" value={idea.id} />
                      {idea.customerId ? <input type="hidden" name="customerId" value={idea.customerId} /> : (
                        <label>კლიენტი
                          <ComboBox name="customerId" required options={customerChoices} />
                        </label>
                      )}
                    </BoundForm>
                  ) : null}
                  {write && idea.lines.length === 0 ? <p className="muted">პროექტად ქცევას ერთი ხაზი მაინც სჭირდება.</p> : null}
                </div>
              </details>
            );
          })}
        </>
      ) : shown.length === 0 ? (
        <p className="card">ამ ხედში პროექტი არ არის.</p>
      ) : shown.map((project) => {
        const actual = spent.get(project.id) ?? D(0);
        const status = STATUS[project.status] ?? { label: project.status, tone: "light" as const };
        const over = actual.gt(D(project.budgetAmount));
        return (
          <details key={project.id} className="project-item">
            <summary className="project-summary">
              <span className="project-who">
                <strong>{project.customer.name}</strong>
                <small>{project.number}</small>
              </span>
              <Badge variant={status.tone}>{status.label}</Badge>
              <span className="project-figure"><small>განფასება</small><strong>{money(project.budgetAmount)}</strong></span>
              <span className={`project-figure${over ? " over" : ""}`}><small>ფაქტი</small><strong>{money(actual)}</strong></span>
              <ChevronDown className="project-chev" size={18} />
            </summary>
            <div className="project-body">
              {project.siteNotes ? <p>ობიექტი: {project.siteNotes}</p> : null}
              {project.lightNotes ? <p>სინათლე: {project.lightNotes}</p> : null}
              <ScopeLines lines={project.lines} />
              <p><Link href={`/projects/${project.id}`}>ბარათი</Link></p>
            </div>
          </details>
        );
      })}
    </section>
  );
}
