"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ChevronDown, ChevronRight, X } from "@/components/icons";
import { rescheduleExcursionDayAction, rescheduleTaskAction } from "@/server/actions/work-actions";

type Kind = "task" | "rental" | "excursion";

export type CalendarChip = {
  id: string;
  kind: Kind;
  label: string;
  title: string;
  details: { label: string; value: string }[];
  time?: string;
  span?: "single" | "start" | "mid" | "end";
  showLabel?: boolean;
  href?: string;
  hrefLabel?: string;
  files?: { id: string; name: string }[];
  late?: boolean;
  movable?: boolean;
};

export type CalendarDay = {
  iso: string;
  inMonth: boolean;
  chips: CalendarChip[];
};

const KINDS: { kind: Kind; label: string; plural: string }[] = [
  { kind: "task", label: "დავალება", plural: "დავალება" },
  { kind: "excursion", label: "ექსკურსია", plural: "ექსკურსია" },
  { kind: "rental", label: "გაქირავება", plural: "გაქირავება" },
];
const KIND_LABEL: Record<Kind, string> = { task: "დავალება", rental: "გაქირავება", excursion: "ექსკურსია" };
const MONTHS = ["იანვარი", "თებერვალი", "მარტი", "აპრილი", "მაისი", "ივნისი", "ივლისი", "აგვისტო", "სექტემბერი", "ოქტომბერი", "ნოემბერი", "დეკემბერი"];
const WEEKDAYS = ["ორშ", "სამ", "ოთხ", "ხუთ", "პარ", "შაბ", "კვი"];
const VISIBLE = 3;
const STORAGE_KEY = "calendar-hidden-kinds";

function dayTitle(iso: string) {
  const [year, month, day] = iso.split("-");
  return `${Number(day)} ${MONTHS[Number(month) - 1]} ${year}`;
}

function agendaTitle(iso: string, index: number) {
  const [, month, day] = iso.split("-");
  return `${WEEKDAYS[index % 7]}, ${Number(day)} ${MONTHS[Number(month) - 1]}`;
}

function canDrag(chip: CalendarChip) {
  return chip.kind === "task" || (chip.kind === "excursion" && chip.movable !== false);
}

export function MonthCalendar({
  title,
  nav,
  today,
  days,
  unscheduled,
}: {
  title: string;
  nav: { prev: string; today: string; next: string; isCurrent: boolean };
  today: string;
  days: CalendarDay[];
  unscheduled: CalendarChip[];
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [over, setOver] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [openDay, setOpenDay] = useState<string | null>(null);
  const [openChip, setOpenChip] = useState<CalendarChip | null>(null);
  const [hidden, setHidden] = useState<Set<Kind>>(new Set());
  const [trayOpen, setTrayOpen] = useState(false);
  const dragged = useRef(false);
  const opener = useRef<HTMLElement | null>(null);
  const dialog = useRef<HTMLDivElement | null>(null);
  const todayRow = useRef<HTMLLIElement | null>(null);

  useEffect(() => {
    try {
      const saved = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? "[]");
      if (Array.isArray(saved)) setHidden(new Set(saved.filter((item): item is Kind => KINDS.some((entry) => entry.kind === item))));
    } catch {
      setHidden(new Set());
    }
  }, []);

  useEffect(() => {
    if (window.matchMedia("(max-width: 640px)").matches) todayRow.current?.scrollIntoView({ block: "start" });
  }, []);

  function toggleKind(kind: Kind) {
    setHidden((current) => {
      const next = new Set(current);
      if (next.has(kind)) next.delete(kind);
      else next.add(kind);
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify([...next]));
      return next;
    });
  }

  const shown = useMemo(
    () => days.map((day) => ({ ...day, chips: day.chips.filter((chip) => !hidden.has(chip.kind)) })),
    [days, hidden],
  );

  const counts = useMemo(() => {
    const seen: Record<Kind, Set<string>> = { task: new Set(), rental: new Set(), excursion: new Set() };
    for (const day of days) {
      if (!day.inMonth) continue;
      for (const chip of day.chips) seen[chip.kind].add(chip.id);
    }
    for (const chip of unscheduled) seen.task.add(chip.id);
    return { task: seen.task.size, rental: seen.rental.size, excursion: seen.excursion.size };
  }, [days, unscheduled]);

  function moveTask(taskId: string, dueOn: string | null) {
    setError("");
    startTransition(async () => {
      try {
        await rescheduleTaskAction(taskId, dueOn);
        router.refresh();
      } catch {
        setError("ვადა ვერ შეიცვალა");
      }
    });
  }

  function moveExcursion(bookingId: string, date: string | null) {
    setError("");
    if (!date) {
      setError("ექსკურსიას თარიღი სჭირდება");
      return;
    }
    startTransition(async () => {
      const result = await rescheduleExcursionDayAction(bookingId, date);
      if (!result.ok) {
        setError(result.message || "თარიღი ვერ შეიცვალა");
        return;
      }
      router.refresh();
    });
  }

  function onDrop(event: React.DragEvent, dueOn: string | null) {
    event.preventDefault();
    setOver(null);
    const raw = event.dataTransfer.getData("text/plain");
    if (!raw) return;
    const sep = raw.indexOf(":");
    const kind = sep === -1 ? "task" : raw.slice(0, sep);
    const id = sep === -1 ? raw : raw.slice(sep + 1);
    if (kind === "excursion") {
      moveExcursion(id, dueOn);
      return;
    }
    if (kind === "task") moveTask(id, dueOn);
  }

  function remember() {
    if (!opener.current && document.activeElement instanceof HTMLElement) opener.current = document.activeElement;
  }

  function showChip(chip: CalendarChip) {
    if (dragged.current) {
      dragged.current = false;
      return;
    }
    remember();
    setOpenChip(chip);
  }

  function showDay(iso: string) {
    remember();
    setOpenChip(null);
    setOpenDay(iso);
  }

  function close() {
    setOpenChip(null);
    setOpenDay(null);
    const target = opener.current;
    opener.current = null;
    window.setTimeout(() => target?.focus(), 0);
  }

  const openDayData = shown.find((day) => day.iso === openDay) ?? null;
  const isOpen = Boolean(openChip || openDayData);

  useEffect(() => {
    if (isOpen) dialog.current?.focus();
  }, [isOpen, openChip]);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape" && (openChip || openDay)) close();
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  });

  const dragProps = {
    onDrag: () => { dragged.current = true; },
    onDragEnd: () => { window.setTimeout(() => { dragged.current = false; }, 0); },
  };

  const agenda = shown
    .map((day, index) => ({ day, index }))
    .filter(({ day }) => day.inMonth && (day.chips.length > 0 || day.iso === today));

  return (
    <div className={pending ? "cal pending" : "cal"}>
      <header className="cal-head">
        <div className="cal-title">
          <h1>{title}</h1>
          <p className="muted">
            {KINDS.map((item) => `${counts[item.kind]} ${item.plural}`).join(" · ")}
          </p>
        </div>
        <nav className="cal-nav" aria-label="თვეები">
          <Link className="cal-nav-btn" href={nav.prev} aria-label="წინა თვე">
            <ChevronRight className="flip" />
          </Link>
          <Link className={nav.isCurrent ? "cal-nav-today current" : "cal-nav-today"} href={nav.today} aria-current={nav.isCurrent ? "date" : undefined}>დღეს</Link>
          <Link className="cal-nav-btn" href={nav.next} aria-label="შემდეგი თვე">
            <ChevronRight />
          </Link>
        </nav>
      </header>

      <div className="cal-filters" role="group" aria-label="ტიპის ფილტრი">
        {KINDS.map((item) => (
          <button
            key={item.kind}
            type="button"
            className={`cal-filter ${item.kind}`}
            aria-pressed={!hidden.has(item.kind)}
            onClick={() => toggleKind(item.kind)}
          >
            <span className="cal-dot" aria-hidden />
            {item.label}
          </button>
        ))}
      </div>

      {error ? <p className="err" role="alert">{error}</p> : null}

      {!hidden.has("task") ? (
        <section
          className={["cal-tray", trayOpen ? "open" : "", over === "none" ? "over" : ""].filter(Boolean).join(" ")}
          onDragOver={(event) => {
            event.preventDefault();
            setOver("none");
          }}
          onDragLeave={() => setOver((current) => current === "none" ? null : current)}
          onDrop={(event) => onDrop(event, null)}
        >
          <button type="button" className="cal-tray-toggle" aria-expanded={trayOpen} onClick={() => setTrayOpen((value) => !value)}>
            <span>ვადის გარეშე · {unscheduled.length}</span>
            <ChevronDown className="chev" />
          </button>
          {trayOpen ? (
            unscheduled.length === 0 ? (
              <p className="muted">აქ გადმოიტანეთ დავალება, თუ ვადა არ სჭირდება.</p>
            ) : (
              <div className="cal-tray-chips">
                {unscheduled.map((chip) => (
                  <ChipView key={chip.id} chip={chip} draggable={canDrag(chip)} onOpen={() => showChip(chip)} {...dragProps} />
                ))}
              </div>
            )
          ) : null}
        </section>
      ) : null}

      <div className="cal-board">
        <div className="cal-weekdays" aria-hidden>
          {WEEKDAYS.map((day, index) => <div key={day} className={index >= 5 ? "weekend" : ""}>{day}</div>)}
        </div>
        <div className="cal-grid" role="grid" aria-label="თვის კალენდარი">
          {shown.map((day, index) => {
            const extra = day.chips.length - VISIBLE;
            return (
              <div
                key={day.iso}
                role="gridcell"
                aria-label={dayTitle(day.iso)}
                className={[
                  "cal-day",
                  day.inMonth ? "" : "outside",
                  index % 7 >= 5 ? "weekend" : "",
                  day.iso === today ? "today" : "",
                  over === day.iso ? "over" : "",
                ].filter(Boolean).join(" ")}
                onDragOver={(event) => {
                  event.preventDefault();
                  setOver(day.iso);
                }}
                onDragLeave={() => setOver((current) => current === day.iso ? null : current)}
                onDrop={(event) => onDrop(event, day.iso)}
              >
                <button
                  type="button"
                  className="cal-num"
                  aria-current={day.iso === today ? "date" : undefined}
                  aria-label={`${dayTitle(day.iso)}${day.chips.length ? `, ${day.chips.length} ჩანაწერი` : ""}`}
                  onClick={() => showDay(day.iso)}
                >
                  {Number(day.iso.slice(8))}
                </button>
                <div className="cal-chips">
                  {day.chips.slice(0, VISIBLE).map((chip) => (
                    <ChipView key={`${chip.kind}-${chip.id}`} chip={chip} draggable={canDrag(chip)} onOpen={() => showChip(chip)} {...dragProps} />
                  ))}
                  {extra > 0 ? (
                    <button type="button" className="cal-more" onClick={() => showDay(day.iso)}>
                      +{extra} მეტი
                    </button>
                  ) : null}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      <ol className="cal-agenda" aria-label="თვის ჩანაწერები">
        {agenda.length === 0 ? <li className="muted">ამ თვეში ჩანაწერი არ არის.</li> : null}
        {agenda.map(({ day, index }) => (
          <li key={day.iso} ref={day.iso === today ? todayRow : undefined} className={day.iso === today ? "cal-agenda-day today" : "cal-agenda-day"}>
            <h2>
              {agendaTitle(day.iso, index)}
              {day.iso === today ? <span className="cal-today-badge">დღეს</span> : null}
            </h2>
            {day.chips.length === 0 ? <p className="muted">ჩანაწერი არ არის.</p> : (
              <div className="cal-agenda-chips">
                {day.chips.map((chip) => (
                  <ChipView key={`${chip.kind}-${chip.id}`} chip={{ ...chip, span: undefined, showLabel: true }} draggable={false} onOpen={() => showChip(chip)} />
                ))}
              </div>
            )}
          </li>
        ))}
      </ol>

      {isOpen ? (
        <div className="cal-backdrop" onClick={close}>
          <div
            ref={dialog}
            tabIndex={-1}
            className="cal-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="cal-dialog-title"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="cal-dialog-head">
              <div>
                {openChip ? <span className={`cal-badge ${openChip.kind}`}><span className="cal-dot" aria-hidden />{KIND_LABEL[openChip.kind]}</span> : null}
                <h2 id="cal-dialog-title">{openChip ? openChip.title : openDayData ? dayTitle(openDayData.iso) : ""}</h2>
              </div>
              <button type="button" className="cal-close" aria-label="დახურვა" onClick={close}><X /></button>
            </div>
            {openChip ? (
              <>
                <dl className="cal-details">
                  {openChip.details.map((row) => (
                    <div key={row.label}>
                      <dt>{row.label}</dt>
                      <dd>{row.value}</dd>
                    </div>
                  ))}
                </dl>
                {openChip.files?.length ? (
                  <div className="cal-files">
                    {openChip.files.map((file) => <a key={file.id} href={`/tasks/files/${file.id}`}>{file.name}</a>)}
                  </div>
                ) : null}
                <div className="cal-dialog-actions">
                  {openDay ? <button type="button" className="secondary" onClick={() => setOpenChip(null)}>უკან</button> : null}
                  {openChip.href ? <Link className="button" href={openChip.href}>{openChip.hrefLabel ?? "გახსნა"}</Link> : null}
                </div>
              </>
            ) : openDayData ? (
              openDayData.chips.length === 0 ? <p className="muted">ამ დღეს ჩანაწერი არ არის.</p> : (
                <div className="cal-agenda-chips">
                  {openDayData.chips.map((chip) => (
                    <ChipView key={`${chip.kind}-${chip.id}`} chip={{ ...chip, span: undefined, showLabel: true }} draggable={false} onOpen={() => setOpenChip(chip)} />
                  ))}
                </div>
              )
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}

function ChipView({
  chip,
  draggable,
  onOpen,
  onDrag,
  onDragEnd,
}: {
  chip: CalendarChip;
  draggable: boolean;
  onOpen: () => void;
  onDrag?: () => void;
  onDragEnd?: () => void;
}) {
  const span = chip.span && chip.span !== "single" ? chip.span : null;
  const quiet = span !== null && !chip.showLabel;
  return (
    <button
      type="button"
      className={["cal-chip", chip.kind, chip.late ? "late" : "", span ? `span-${span}` : "", quiet ? "quiet" : "", draggable ? "draggable" : ""].filter(Boolean).join(" ")}
      draggable={draggable}
      aria-label={`${KIND_LABEL[chip.kind]}: ${chip.time ? `${chip.time} ` : ""}${chip.label}${chip.late ? ", ვადაგადაცილებული" : ""}`}
      title={chip.label}
      onClick={(event) => {
        event.stopPropagation();
        onOpen();
      }}
      onDragStart={(event) => {
        if (!draggable) {
          event.preventDefault();
          return;
        }
        onDrag?.();
        event.dataTransfer.setData("text/plain", `${chip.kind}:${chip.id}`);
        event.dataTransfer.effectAllowed = "move";
      }}
      onDragEnd={onDragEnd}
    >
      {quiet ? null : (
        <>
          {chip.late ? <span className="cal-late" aria-hidden>!</span> : null}
          {chip.time ? <span className="cal-time">{chip.time}</span> : null}
          <span className="cal-label">{chip.label}</span>
        </>
      )}
    </button>
  );
}
