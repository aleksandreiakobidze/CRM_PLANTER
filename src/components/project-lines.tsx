import Link from "next/link";
import { BoundForm } from "@/components/bound-form";
import { ComboBox } from "@/components/combo-box";
import { ChevronDown } from "@/components/icons";
import { Badge } from "@/components/ui/badge";
import { markNewYearAction } from "@/server/actions/ops-actions";
import type { Actor } from "@/server/auth/permissions";
import { canAccessPath } from "@/server/auth/nav-access";
import { customerCount, type BoardCustomer, type BoardLine, type BoardMoney } from "@/server/features/projects/project-board";
import { moneyPrint } from "@/server/money";

function money(value: { toString(): string }) {
  return `${moneyPrint(value)} ₾`;
}

function destination(actor: Actor, href: string) {
  return canAccessPath(actor, href) ? href : null;
}

function Figures({ primary, second }: { primary: BoardMoney; second?: BoardMoney }) {
  return (
    <>
      <span className="project-figure">
        <small>{primary.label}</small>
        <strong>{money(primary.amount)}</strong>
      </span>
      {second ? (
        <span className={`project-figure${second.over ? " over" : ""}`}>
          <small>{second.label}</small>
          <strong>{money(second.amount)}</strong>
        </span>
      ) : null}
    </>
  );
}

function Docs({ actor, customer }: { actor: Actor; customer: BoardCustomer }) {
  if (customer.docs.length === 0) return null;
  return (
    <div className="project-scope project-docs">
      <table>
        <tbody>
          {customer.docs.map((doc) => {
            const href = destination(actor, doc.href);
            return (
              <tr key={doc.id}>
                <td>{href ? <Link href={href}>{doc.title}</Link> : doc.title}</td>
                <td>{doc.meta}</td>
                <td><Badge variant={doc.tone}>{doc.status}</Badge></td>
                <td>{money(doc.amount)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function CustomerItem({ actor, customer }: { actor: Actor; customer: BoardCustomer }) {
  const href = destination(actor, customer.href);
  return (
    <details className="project-item">
      <summary className="project-summary">
        <span className="project-who"><strong>{customer.name}</strong></span>
        <Badge variant={customer.tone}>{customer.status}</Badge>
        <Figures primary={customer.primary} second={customer.second} />
        <ChevronDown className="project-chev" size={18} />
      </summary>
      <div className="project-body">
        {href ? <p><Link href={href}>კლიენტის ბარათი</Link></p> : null}
        <Docs actor={actor} customer={customer} />
      </div>
    </details>
  );
}

export function ProjectLines({
  actor,
  lines,
  markChoices,
}: {
  actor: Actor;
  lines: BoardLine[];
  markChoices: { value: string; label: string }[] | null;
}) {
  return (
    <>
      {lines.map((line) => {
        const count = customerCount(line);
        return (
          <details key={line.id} className="project-item">
            <summary className="project-summary">
              <span className="project-who">
                <strong>{line.label}</strong>
                <small>{count} კლიენტი · {line.hint}</small>
              </span>
              <Figures primary={line.primary} second={line.second} />
              <ChevronDown className="project-chev" size={18} />
            </summary>
            <div className="project-body">
              {line.id === "new_year" && markChoices ? (
                markChoices.length > 0 ? (
                  <BoundForm action={markNewYearAction} label="კომპლექტად მონიშვნა">
                    <label>ინვოისი<ComboBox name="invoiceId" required options={[{ value: "", label: "აირჩიეთ ინვოისი" }, ...markChoices]} /></label>
                  </BoundForm>
                ) : (
                  <p className="muted">მოსანიშნი ინვოისი არ არის. ნიშანი ინვოისის ბარათზეც იდება.</p>
                )
              ) : null}
              {line.groups ? line.groups.map((group) => (
                <section key={group.id} className="project-group">
                  <h3>{group.label} · {group.customers.length}</h3>
                  {group.customers.length === 0 ? <p className="muted">კლიენტი არ არის.</p> : (
                    <div className="project-customers">
                      {group.customers.map((customer) => <CustomerItem key={customer.id} actor={actor} customer={customer} />)}
                    </div>
                  )}
                </section>
              )) : count === 0 ? (
                <p className="muted">კლიენტი ჯერ არ არის.</p>
              ) : (
                <div className="project-customers">
                  {line.customers.map((customer) => <CustomerItem key={customer.id} actor={actor} customer={customer} />)}
                </div>
              )}
            </div>
          </details>
        );
      })}
    </>
  );
}
