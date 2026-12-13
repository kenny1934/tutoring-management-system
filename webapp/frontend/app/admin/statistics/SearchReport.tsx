import { useState } from "react";
import { Bar, CartesianGrid, ComposedChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Segmented } from "@/components/controls";

type Daily = { day: string; opens: number; staff: number };
type Outcomes = { empty: number; matched: number };

export type SearchUsage = {
  tracking_start: string;
  daily: Daily[];
  staff: number;
  sources: { sidebar: number; keyboard: number; mobile: number };
  returns: number;
  dismissed: number;
  selections: Record<string, number>;
  results: { records: Outcomes; courseware: Outcomes };
};

const sourceNames = { sidebar: "Desktop sidebar", keyboard: "Keyboard shortcut", mobile: "Mobile header" };
const selectionNames: Record<string, string> = {
  student: "Students", enrollment: "Enrolments", session: "Sessions", exam: "Exams", page: "Pages",
  action: "Commands", recent: "Recent searches", suggestion: "Suggested actions",
  courseware: "Courseware", utility: "Utilities", help: "Help",
};
const number = new Intl.NumberFormat("en-GB");
const percent = new Intl.NumberFormat("en-GB", { style: "percent", maximumFractionDigits: 1 });
const dates = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const date = (iso: string) => dates.format(new Date(iso));
const sum = (counts: Record<string, number>) => Object.values(counts).reduce((n, value) => n + value, 0);
const total = (result: Outcomes) => result.empty + result.matched;
const ratio = (n: number, base: number) => base ? percent.format(n / base) : "—";
const heading = "font-semibold text-base text-foreground";
const note = "text-sm text-ink-subtle";
const views = [{ value: "chart", label: "Chart" }, { value: "table", label: "Table" }];

function Activity({ days }: { days: Daily[] }) {
  const [view, setView] = useState("chart");
  return (
    <section className="border-b border-line py-5">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <h2 className={heading}>Daily activity</h2>
        <Segmented label="Daily activity view" value={view} options={views} onChange={setView} />
      </div>
      {view === "table" ? (
        <div className="max-h-72 overflow-auto" tabIndex={0} role="region" aria-label="Daily counts">
          <table className="w-full text-right text-sm">
            <thead className="sticky top-0 bg-paper"><tr>
              <th scope="col" className="py-2 text-left">Date</th>
              <th scope="col">Opens</th><th scope="col">Unique staff</th>
            </tr></thead>
            <tbody>{days.map(row => <tr key={row.day} className="border-t border-line">
              <th scope="row" className="py-2 text-left font-normal">{date(row.day)}</th>
              <td>{number.format(row.opens)}</td><td>{number.format(row.staff)}</td>
            </tr>)}</tbody>
          </table>
        </div>
      ) : <>
        <div className="mb-3 flex gap-5 text-sm">
          <span className="flex items-center gap-2"><span className="size-3 rounded-sm bg-accent-ink" />Opens</span>
          <span className="flex items-center gap-2"><span className="h-0.5 w-4 bg-teal-700 dark:bg-teal-300" />Unique staff</span>
        </div>
        <div className="h-52 min-w-0 text-teal-700 dark:text-teal-300">
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={days} margin={{ top: 6, right: 12, left: 0, bottom: 0 }}>
              <CartesianGrid vertical={false} stroke="var(--color-line)" />
              <XAxis dataKey="day" tickFormatter={day => date(day).slice(0, -5)} minTickGap={15}
                tick={{ fill: "var(--color-ink-subtle)", fontSize: 12 }} tickLine={false} axisLine={false} />
              <YAxis allowDecimals={false} width={42} tickLine={false} axisLine={false}
                tick={{ fill: "var(--color-ink-subtle)", fontSize: 12 }} />
              <Tooltip labelFormatter={day => date(String(day))} cursor={{ fill: "var(--color-tint)" }}
                contentStyle={{ background: "var(--color-paper)", color: "var(--color-foreground)", borderColor: "var(--color-line)", fontSize: 14 }} />
              <Bar name="Opens" dataKey="opens" fill="var(--color-accent-ink)" radius={[4, 4, 0, 0]} maxBarSize={54} isAnimationActive={false} />
              <Line name="Unique staff" dataKey="staff" stroke="currentColor" strokeWidth={2.5}
                dot={days.length <= 7 ? { r: 4, fill: "var(--color-paper)" } : false} isAnimationActive={false} />
            </ComposedChart>
          </ResponsiveContainer>
        </div>
      </>}
    </section>
  );
}

function Breakdown({ counts, labels }: { counts: Record<string, number>; labels: Record<string, string> }) {
  const base = sum(counts);
  const rows = Object.entries(counts).sort(([a, x], [b, y]) => y - x || a.localeCompare(b));
  return <dl className="mt-4 space-y-3">
    {rows.map(([key, n]) => <div key={key} className="grid grid-cols-[1fr_auto] items-center gap-x-2 gap-y-1 text-sm">
      <dt>{labels[key]}</dt>
      <dd>{number.format(n)} <span className="inline-block w-16 text-right text-ink-subtle">{ratio(n, base)}</span></dd>
      <div aria-hidden="true" className="col-span-2 h-1.5 overflow-hidden rounded-full bg-tint">
        <div className="h-full rounded-full bg-accent-ink" style={{ width: base ? n * 100 / base + "%" : 0 }} />
      </div>
    </div>)}
  </dl>;
}

export function SearchReport({ data }: { data: SearchUsage }) {
  const { daily, sources, selections, results } = data;
  const first = daily[0]?.day;
  const last = daily.at(-1)?.day;
  const opens = sum(sources);
  const searches = total(results.records) + total(results.courseware);
  const empty = results.records.empty + results.courseware.empty;
  const metrics = [
    ["Search opens", number.format(opens)], ["Unique staff", number.format(data.staff)],
    ["Suggestions used", number.format(selections.suggestion ?? 0)], ["Searches with no results", ratio(empty, searches)],
  ];
  return (
    <div className="@container tabular-nums">
      <div className="my-4 text-sm text-ink-subtle">
        <p>All centres · {first && last && (first === last ? date(first) : date(first) + " – " + date(last))} · Hong Kong time · <span className="whitespace-nowrap">Today so far</span></p>
        {first === data.tracking_start && <p>Tracking began on the evening of {date(first)}. Earlier activity is unavailable.</p>}
      </div>
      {!opens && !data.returns && !data.dismissed && !sum(selections) && !searches ? (
        <p role="status" className="border-t border-line py-10 text-center">No search activity recorded in this period.</p>
      ) : <>
        <dl className="grid grid-cols-2 items-end gap-5 border-y border-line py-5 @2xl:grid-cols-4">
          {metrics.map(([label, value]) => <div key={label}>
            <dt className={note + " leading-5"}>{label}</dt><dd className="mt-1 text-2xl font-semibold">{value}</dd>
          </div>)}
        </dl>
        <Activity days={daily} />
        <div className="grid gap-7 py-6 @2xl:grid-cols-2 @2xl:gap-12">
          <div className="space-y-7">
            <section>
              <h2 className={heading}>How staff opened Search</h2>
              <Breakdown counts={sources} labels={sourceNames} />
              <p className={note + " mt-4"}>Returns via Back ({number.format(data.returns)}) are excluded from opens and unique staff.</p>
            </section>
            <section>
              <h2 className={heading}>Searches with no results</h2>
              <dl className="mt-2 divide-y divide-line text-sm">
                {Object.entries(results).map(([key, result]) => <div key={key} className="flex items-center justify-between gap-2 py-2">
                  <dt>{key === "records" ? "Records" : "Courseware"}</dt>
                  <dd>{total(result) ? `${number.format(result.empty)} of ${number.format(total(result))}` : "No searches"}
                    <span className="inline-block w-16 text-right text-ink-subtle">{ratio(result.empty, total(result))}</span>
                  </dd>
                </div>)}
              </dl>
              <p className={note + " mt-2"}>Only completed searches count. One opening can include several searches.</p>
            </section>
          </div>
          <section>
            <h2 className={heading}>What staff selected</h2>
            {sum(selections) ? <Breakdown counts={Object.fromEntries(Object.entries(selections).filter(([, n]) => n > 0))} labels={selectionNames} />
              : <p className={note + " mt-3"}>No selections recorded.</p>}
            <p className="mt-5 flex items-center justify-between gap-2 border-t border-line pt-4 text-sm">Closed without a selection
              <strong>{number.format(data.dismissed)}</strong>
            </p>
          </section>
        </div>
      </>}
    </div>
  );
}
