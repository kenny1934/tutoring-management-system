import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { ChevronRight, X } from "lucide-react";
import { Bar, BarChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Segmented } from "@/components/controls";
import { useBackToClose } from "@/hooks/useBackToClose";
import { useOverlayLayer } from "@/hooks/useOverlayLayer";
import { fetchAPI } from "@/lib/api";

type Selection = { metric: string; label: string; day?: string; staff?: boolean };
type Detail = {
  total: number; base: number | null; previous: number | null; previous_base: number | null;
  staff: { name: string; active_days: number | null }[];
  daily: { day: string; count: number; staff: number }[];
  groups: Record<string, Record<string, number>>;
  ratings?: Record<string, Record<string, Record<string, number>>>;
};
const frequency = "Days used per person";
const dayLabel = (count: number) => count + (count === 1 ? " day" : " days");
const Open = createContext<(selection: Selection) => void>(() => {});
const fmt = new Intl.NumberFormat("en-GB");
const date = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
const shortDate = (day: string) => date.format(new Date(day));
const value = (n: number, base: number | null) => base == null ? fmt.format(n)
  : base ? (100 * n / base).toFixed(1).replace(/\.0$/, "") + "%" : "—";
const sessions = new Set(["attended", "classwork", "homework", "reviewed", "annotated", "rated", "notes"]);

export function Drill({ children, className, ...selection }: Selection & { children: ReactNode; className?: string }) {
  const open = useContext(Open);
  return <button type="button" aria-haspopup="dialog" title={selection.staff ? "View staff · " + selection.label : selection.label}
    onClick={() => open(selection)}
    className={"cursor-pointer rounded-sm hover:text-accent-ink focus-visible:outline-accent-ink " + (className ?? "")}>
    {children}
  </button>;
}

export function Details({ days, children }: { days: string; children: ReactNode }) {
  const [selected, setSelected] = useState<Selection | null>(null);
  return <Open.Provider value={setSelected}>
    {children}
    {selected && <Drawer selected={selected} days={days} close={() => setSelected(null)} />}
  </Open.Provider>;
}

function Drawer({ selected, days, close }: { selected: Selection; days: string; close: () => void }) {
  const { label, metric, day, staff } = selected;
  const dialog = useRef<HTMLDialogElement>(null);
  const [tab, setTab] = useState(staff ? "staff" : "summary");
  const [activeDays, setActiveDays] = useState<number | null>(null);
  const [selectedGroup, setSelectedGroup] = useState<string>();
  const [data, setData] = useState<Detail>();
  const [retry, setRetry] = useState(0);
  const [failed, setFailed] = useState(false);
  useOverlayLayer(true, { lockScroll: true });
  useBackToClose(true, close);
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    if (el.animate && !window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      el.animate([{ transform: "translateX(100%)" }, { transform: "translateX(0)" }],
        { duration: 220, easing: "cubic-bezier(0.2, 0, 0, 1)" });
    }
    return () => el.close();
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    const query = new URLSearchParams({ days, metric });
    if (day) query.set("day", day);
    fetchAPI<Detail>("/events/statistic?" + query, { signal: controller.signal, cache: "no-store" })
      .then(result => { if (!controller.signal.aborted) setData(result); })
      .catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [days, metric, day, retry]);

  const staffLabel = sessions.has(metric) ? "Assigned tutors" : "Staff";
  return <dialog ref={dialog} aria-labelledby="statistic-title" onCancel={close}
    onClick={event => { if (event.target === event.currentTarget) close(); }}
    className="fixed inset-0 m-0 ml-auto h-dvh max-h-none w-full max-w-xl overflow-hidden bg-paper text-foreground shadow-2xl backdrop:bg-black/35">
    <div className="flex h-full flex-col tabular-nums">
      <div className="border-b border-line px-5 py-4 sm:px-7">
        <div className="flex items-center justify-between gap-3">
          <div>
            <p className="text-xs text-ink-subtle">{day ? shortDate(day) : days + " days"} · Teaching staff</p>
            <h2 id="statistic-title" className="mt-1 text-xl font-semibold">{label}</h2>
          </div>
          <button aria-label="Close breakdown" className="cursor-pointer rounded-full p-3 hover:bg-tint" onClick={close}><X size={19} /></button>
        </div>
        {data && <div className="mt-4"><Segmented label="Breakdown view" value={tab} onChange={next => { setActiveDays(null); setTab(next); }}
          options={[{ value: "summary", label: "Breakdown" }, { value: "staff", label: staffLabel + " (" + data.staff.length + ")" }]} /></div>}
      </div>
      <div key={tab} className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-5 sm:px-7">
        {failed ? <p role="alert">Couldn’t load details. <button className="underline" onClick={() => {
          setFailed(false); setRetry(n => n + 1);
        }}>Retry</button></p> : !data ? <p role="status">Loading…</p>
          : tab === "staff" ? <Names staff={data.staff} activeDays={activeDays} clear={() => setActiveDays(null)} />
          : <Summary data={data} metric={metric} day={day} days={days}
              group={selectedGroup ?? Object.keys(data.groups)[0]} setGroup={setSelectedGroup}
              showStaff={count => { setActiveDays(count); setTab("staff"); }} />}
      </div>
    </div>
  </dialog>;
}

function Names({ staff, activeDays, clear }: {
  staff: Detail["staff"]; activeDays: number | null; clear: () => void;
}) {
  const [query, setQuery] = useState("");
  const people = activeDays == null ? staff : staff.filter(person => person.active_days === activeDays);
  const matches = people.filter(person => person.name.toLowerCase().includes(query.trim().toLowerCase()));
  return <>
    {activeDays != null && <div className="mb-3 flex items-center justify-between gap-2 text-sm">
      <span className="font-medium">{dayLabel(activeDays)} · {people.length} staff</span>
      <button type="button" onClick={() => { setQuery(""); clear(); }}
        className="cursor-pointer py-2 text-accent-ink underline underline-offset-4">Show all staff</button>
    </div>}
    {people.length > 8 && <input type="search" aria-label="Find staff" placeholder="Find staff" value={query}
      onChange={event => setQuery(event.target.value)} className="mb-3 w-full rounded-lg border border-line bg-field-fill px-3 py-2" />}
    <ul className="divide-y divide-line">{matches.map(({ name, active_days }) => <li key={name} className="flex items-center gap-3 py-3 text-sm">
      <span aria-hidden className="grid size-8 shrink-0 place-items-center rounded-full bg-tint font-semibold text-accent-ink">{name.slice(0, 1).toUpperCase()}</span>
      <span>{name}</span>
      {active_days != null && <span className="ml-auto shrink-0 text-ink-subtle">{dayLabel(active_days)}</span>}
    </li>)}</ul>
    {!matches.length && <p className="text-sm text-ink-subtle">{staff.length ? "No matches" : "No staff in this period"}</p>}
  </>;
}

function Summary({ data, metric, day, days, group, setGroup, showStaff }: {
  data: Detail; metric: string; day?: string; days: string;
  group: string; setGroup: (group: string) => void; showStaff: (count: number) => void;
}) {
  const { total, base, previous, previous_base, groups, daily } = data;
  const people = metric === "staff.active" || metric === "search.staff";
  const unit = metric === "eligible" ? "Teaching staff" : people ? "Staff" : metric === "search.empty" ? "Empty searches" : sessions.has(metric) ? "Sessions" : "Actions";
  const [filter, setFilter] = useState("");
  const filters = Object.entries(data.ratings ?? {}).flatMap(([category, ratings]) =>
    Object.entries(ratings).map(([label, distribution]) => ({ label: category + " · " + label, distribution })));
  const rating = group === "Rating" && filters.find(item => item.label === filter);
  const rows = Object.entries(rating ? rating.distribution : groups[group] ?? {}).sort((a, b) => {
    if (group === "Rating") return b[0].length - a[0].length;
    if (group === "Weekday") return "MonTueWedThuFriSatSun".indexOf(a[0]) - "MonTueWedThuFriSatSun".indexOf(b[0]);
    if (group === frequency || group === "Exercises per session") return Number(a[0]) - Number(b[0]);
    return b[1] - a[1];
  });
  const sum = rows.reduce((n, [, count]) => n + count, 0);
  return <div className="space-y-6">
    <div className="flex items-end justify-between gap-3">
      <div><p className="text-sm text-ink-subtle">{unit}</p>
        <strong className="text-3xl">{value(total, base)}</strong>
        {base != null && <span className="ml-2 text-sm text-ink-subtle">{fmt.format(total)} / {fmt.format(base)}</span>}
      </div>
      {previous != null && <div className="text-right"><p className="text-sm text-ink-subtle">{day ? "Previous day" : "Previous " + days + " days"}</p>
        <span className="text-xl font-medium">{value(previous, previous_base)}</span></div>}
    </div>
    {!people && !sessions.has(metric) && metric !== "eligible" && data.staff.length > 0 && <p className="text-sm text-ink-subtle">
      {Number((total / data.staff.length).toFixed(1))} {unit.toLowerCase()} per person
    </p>}
    {daily.length > 1 && <div className="h-44 text-accent-ink">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={daily}>
          <XAxis dataKey="day" tickFormatter={shortDate} minTickGap={15} tickLine={false} axisLine={false} fontSize={12} />
          <YAxis width={35} allowDecimals={false} tickLine={false} axisLine={false} fontSize={12} />
          <Tooltip labelFormatter={d => shortDate(String(d))} cursor={{ fill: "var(--color-tint)" }}
            contentStyle={{ background: "var(--color-paper)", color: "var(--color-foreground)", borderColor: "var(--color-line)" }} />
          <Bar name={unit} dataKey="count" fill="var(--color-accent-ink)" radius={[4, 4, 0, 0]} maxBarSize={42} isAnimationActive={false} />
        </BarChart>
      </ResponsiveContainer>
    </div>}
    {rows.length > 0 && <section className="border-t border-line pt-4">
      <div className="flex flex-wrap gap-x-4 gap-y-1">
        {Object.keys(groups).map(key => <button type="button" key={key} aria-pressed={group === key} onClick={() => setGroup(key)}
          className="cursor-pointer border-b-2 border-transparent py-2 text-sm text-ink-subtle aria-pressed:border-accent-ink aria-pressed:text-accent-ink">{key}</button>)}
      </div>
      {group === "Rating" && filters.length > 0 && <select aria-label="Filter ratings" value={filter}
        className="mt-4 max-w-full rounded-lg border border-line bg-paper p-2 text-sm"
        onChange={event => setFilter(event.target.value)}>
        <option value="">All ratings</option>
        {filters.map(({ label }) => <option key={label}>{label}</option>)}
      </select>}
      {group === frequency ? <div className="mt-3">
        {rows.map(([key, count]) => <button key={key} type="button" onClick={() => showStaff(Number(key))}
          aria-label={dayLabel(Number(key)) + " · " + count + " staff"}
          className="grid w-full cursor-pointer grid-cols-[1fr_auto] items-center gap-2 rounded-md px-1 py-3 text-left text-sm hover:bg-tint">
          <span>{dayLabel(Number(key))}</span>
          <span className="flex items-center gap-3">{count} staff
            <span className="w-14 text-right text-ink-subtle">{value(count, sum)}</span>
            <ChevronRight size={16} className="text-accent-ink" aria-hidden />
          </span>
          <span aria-hidden className="col-span-2 h-1.5 rounded-full bg-tint">
            <span className="block h-full rounded-full bg-accent-ink" style={{ width: count * 100 / sum + "%" }} />
          </span>
        </button>)}
      </div> : <dl className="mt-4 space-y-4">{rows.map(([name, n]) => <div key={name} className="grid grid-cols-[1fr_auto] gap-2 text-sm">
        <dt className="break-words">{name}</dt>
        <dd>{fmt.format(n)} <span className="inline-block w-16 text-right text-ink-subtle">{value(n, sum)}</span></dd>
        <div aria-hidden className="col-span-2 h-1.5 rounded-full bg-tint">
          <div className="h-full rounded-full bg-accent-ink" style={{ width: (sum ? n * 100 / sum : 0) + "%" }} />
        </div>
      </div>)}</dl>}
    </section>}
  </div>;
}
