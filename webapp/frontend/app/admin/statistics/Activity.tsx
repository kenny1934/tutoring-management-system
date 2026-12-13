import { ChevronRight } from "lucide-react";
import { Drill } from "./Detail";
import { Bar, CartesianGrid, ComposedChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Segmented } from "@/components/controls";

export const number = new Intl.NumberFormat("en-GB");
const percent = new Intl.NumberFormat("en-GB", { style: "percent", maximumFractionDigits: 1 });
const dates = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
export const date = (iso: string) => dates.format(new Date(iso));
export const sum = (counts: Record<string, number>) => Object.values(counts).reduce((n, value) => n + value, 0);

export const ratio = (n: number, base: number) => base ? percent.format(n / base) : "—";
export const heading = "font-semibold text-base text-foreground";
export const note = "text-sm text-ink-subtle";
const views = [{ value: "chart", label: "Chart" }, { value: "table", label: "Table" }];

export function Scope({ days, notice }: { days: { day: string }[]; notice?: string }) {
  const first = days[0]?.day;
  const last = days.at(-1)?.day;
  return <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-3 text-xs text-ink-subtle">
    <span>Teaching staff · All centres</span>
    {first && last && <span>{dates.formatRange(new Date(first), new Date(last))} · HKT</span>}
    {notice && <span className="basis-full text-accent-ink">{notice}</span>}
  </div>;
}

export type ViewProps = { view: string; setView: (view: string) => void };
type Point = { day: string; count: number; secondary?: number };

export function Activity({ keys, days, primary, secondary, view, setView }: ViewProps & {
  keys: [string, string?]; days: Point[]; primary: string; secondary?: string;
}) {
  return (
    <section className="border-b border-line py-5">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <h2 className={heading}>{secondary ? "Daily activity" : "Daily active staff"}</h2>
        <Segmented label="Daily activity view" value={view} options={views} onChange={setView} />
      </div>
      {view === "table" ? (
        <div className="max-h-72 overflow-auto" tabIndex={0} role="region" aria-label="Daily counts">
          <table className="w-full text-right text-sm">
            <thead className="sticky top-0 bg-paper"><tr>
              <th scope="col" className="py-2 text-left">Date</th>
              <th scope="col">{primary}</th>{secondary && <th scope="col">{secondary}</th>}
            </tr></thead>
            <tbody>{days.map(row => <tr key={row.day} className="border-t border-line">
              <th scope="row" className="py-2 text-left font-normal">{date(row.day)}</th>
              <td><Drill label={primary} metric={keys[0]} day={row.day} staff={keys[0] === "staff.active"} className="py-2 text-accent-ink underline decoration-dotted underline-offset-4">{number.format(row.count)}</Drill></td>
              {secondary && keys[1] && <td><Drill label={secondary} metric={keys[1]} day={row.day} staff={keys[1] === "search.staff"} className="py-2 text-accent-ink underline decoration-dotted underline-offset-4">{number.format(row.secondary ?? 0)}</Drill></td>}
            </tr>)}</tbody>
          </table>
        </div>
      ) : <>
        {secondary && <div className="mb-3 flex gap-5 text-sm">
          <span className="flex items-center gap-2"><span className="size-3 rounded-sm bg-accent-ink" />{primary}</span>
          <span className="flex items-center gap-2"><span className="h-0.5 w-4 bg-teal-700 dark:bg-teal-300" />{secondary}</span>
        </div>}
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
              <Bar name={primary} dataKey="count" fill="var(--color-accent-ink)" radius={[4, 4, 0, 0]} maxBarSize={54} isAnimationActive={false} />
              {secondary && <Line name={secondary} dataKey="secondary" stroke="currentColor" strokeWidth={2.5}
                dot={days.length <= 7 ? { r: 4, fill: "var(--color-paper)" } : false} isAnimationActive={false} />}
            </ComposedChart>
          </ResponsiveContainer>
        </div>
      </>}
    </section>
  );
}

export function Metrics({ metrics }: { metrics: [string, string, string][] }) {
  return (
    <dl className="grid grid-cols-2 items-end gap-5 border-y border-line py-5 @2xl:grid-cols-4">
      {metrics.map(([label, value, metric]) => <div key={label} className="relative">
        <dt className={note + " leading-5"}>{label}</dt>
        <dd className="mt-1 text-2xl font-semibold">
          <Drill metric={metric} label={label} staff={metric === "staff.active" || metric === "search.staff"}
            className="flex items-center gap-2 after:absolute after:inset-0">
            {value}<ChevronRight aria-hidden size={16} className="text-ink-subtle" />
          </Drill>
        </dd>
      </div>)}
    </dl>
  );
}
