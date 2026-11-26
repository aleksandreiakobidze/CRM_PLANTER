import Link from "next/link";

function dotted(iso: string) {
  const [year, month, day] = iso.split("-");
  return year && month && day ? `${day}.${month}.${year}` : iso;
}

export function PeriodNote({
  from,
  to,
  clearHref,
  text,
}: {
  from?: string;
  to?: string;
  clearHref: string;
  text?: string;
}) {
  const range = from && to ? `${dotted(from)} — ${dotted(to)}` : "";
  const label = [text, range].filter(Boolean).join(" · ");
  if (!label) return null;
  return (
    <p className="period-note">
      <span>{label}</span>
      <Link href={clearHref}>გასუფთავება</Link>
    </p>
  );
}
