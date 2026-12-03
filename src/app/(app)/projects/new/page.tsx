import Link from "next/link";
import { BoundForm } from "@/components/bound-form";
import { ComboBox } from "@/components/combo-box";
import { ProjectLineEditor } from "@/components/project-line-editor";
import { customerOption } from "@/lib/customer-option";
import { createProjectAction } from "@/server/actions/ops-actions";
import { getActor } from "@/server/auth/session";
import { getDb } from "@/server/db";

export default async function NewProjectPage() {
  const actor = await getActor();
  const customers = await getDb().customer.findMany({
    where: { organizationId: actor.organizationId, mergedIntoId: null },
    orderBy: { name: "asc" },
  });
  return (
    <section className="card">
      <div className="page-head">
        <Link className="back" href="/projects">პროექტები</Link>
        <h1>ახალი პროექტი</h1>
        <p>ობიექტი, სინათლე და განფასების ხაზები. ჯამი ხაზებიდან ითვლება. ფაქტობრივი ხარჯი ბარათზე იწერება.</p>
      </div>
      <BoundForm action={createProjectAction} label="შენახვა">
        <input type="hidden" name="postingKey" value={crypto.randomUUID()} />
        <label>კლიენტი
          <ComboBox name="customerId" required options={customers.map(customerOption)} />
        </label>
        <label>ობიექტი / ზომები<textarea name="siteNotes" /></label>
        <label>სინათლე<textarea name="lightNotes" /></label>
        <ProjectLineEditor />
      </BoundForm>
    </section>
  );
}
