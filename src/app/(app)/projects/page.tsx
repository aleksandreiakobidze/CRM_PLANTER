import Link from "next/link";
import { ChevronDown } from "@/components/icons";
import { BoundForm } from "@/components/bound-form";
import { ComboBox } from "@/components/combo-box";
import { ProjectLineEditor } from "@/components/project-line-editor";
import { ProjectLines } from "@/components/project-lines";
import { Badge } from "@/components/ui/badge";
import { customerOption } from "@/lib/customer-option";
import { createIdeaAction, promoteIdeaAction, updateIdeaAction } from "@/server/actions/ops-actions";
import { can } from "@/server/auth/permissions";
import { getActor } from "@/server/auth/session";
import { getDb } from "@/server/db";
import { loadProjectBoard } from "@/server/features/projects/project-board";
import { D, moneyPrint } from "@/server/money";

const KINDS = [
  ["material", "მასალა"],
  ["labor", "სამუშაო"],
  ["transport", "ტრანსპორტი"],
] as const;

type Line = { kind: string; description: string; quantity: { toString(): string }; amount: { toString(): string } };

function money(value: { toString(): string }) {
  return `${moneyPrint(value)} ₾`;
}

function fieldQty(value: { toString(): string }) {
  const [whole, fraction = ""] = value.toString().split(".");
  const trimmed = fraction.replace(/0+$/, "");
  return trimmed ? `${whole}.${trimmed}` : whole;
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
                    <td>{fieldQty(line.quantity)}</td>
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
  const ideasView = params.view === "ideas";
  const write = can(actor, "sales.write");
  const canMark = write || can(actor, "finance.write");
  const db = getDb();
  const [board, ideas, customers] = await Promise.all([
    ideasView ? Promise.resolve(null) : loadProjectBoard(actor, canMark),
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
  const customerChoices = customers.map(customerOption);

  return (
    <section className="grid">
      <div className="row">
        <div className="page-head">
          <h1>პროექტები</h1>
          <p>ხაზი იშლება კლიენტებად, კლიენტი კი თავის ჩანაწერებად.</p>
        </div>
        {write ? (
          <div className="actions">
            <Link className="button" href="/projects/new">ახალი პროექტი</Link>
          </div>
        ) : null}
      </div>
      <nav className="doc-tabs" aria-label="პროექტების ხედი">
        <Link href="/projects" aria-current={ideasView ? undefined : "page"}>პროექტები</Link>
        <Link href="/projects?view=ideas" aria-current={ideasView ? "page" : undefined}>
          იდეები
          <span>{ideas.length}</span>
        </Link>
      </nav>
      {ideasView ? (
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
            const ideaTotal = idea.lines.reduce((sum, line) => sum.plus(D(line.amount)), D(0));
            return (
              <details key={idea.id} className="project-item">
                <summary className="project-summary">
                  <span className="project-who">
                    <strong>{idea.title}</strong>
                    <small>{idea.customer?.name ?? "კლიენტის გარეშე"}</small>
                  </span>
                  <Badge>იდეა</Badge>
                  <span className="project-figure"><small>განფასება</small><strong>{money(ideaTotal)}</strong></span>
                  <ChevronDown className="project-chev" size={18} />
                </summary>
                <div className="project-body">
                  {write ? (
                    <BoundForm action={updateIdeaAction} label="შენახვა">
                      <input type="hidden" name="ideaId" value={idea.id} />
                      <label>სათაური<input name="title" required defaultValue={idea.title} /></label>
                      <label>კლიენტი
                        <ComboBox name="customerId" defaultValue={idea.customerId ?? ""} options={[{ value: "", label: "კლიენტის გარეშე" }, ...customerChoices]} />
                      </label>
                      <label>შენიშვნა<textarea name="note" defaultValue={idea.note ?? ""} /></label>
                      <ProjectLineEditor initial={idea.lines.map((line) => ({
                        kind: line.kind,
                        description: line.description,
                        quantity: fieldQty(line.quantity),
                        amount: D(line.amount).toFixed(2),
                      }))} />
                    </BoundForm>
                  ) : (
                    <>
                      {idea.note ? <p>{idea.note}</p> : null}
                      <ScopeLines lines={idea.lines} />
                    </>
                  )}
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
      ) : (
        <ProjectLines actor={actor} lines={board?.lines ?? []} markChoices={canMark ? board?.markChoices ?? [] : null} />
      )}
    </section>
  );
}
