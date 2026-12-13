import { Drill } from "./Detail";
import { Activity, Metrics, Scope, date, heading, note, number, ratio, sum, type ViewProps } from "./Activity";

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
const total = (result: Outcomes) => result.empty + result.matched;

function Breakdown({ counts, labels, prefix }: { prefix: string; counts: Record<string, number>; labels: Record<string, string> }) {
  const base = sum(counts);
  const rows = Object.entries(counts).sort(([a, x], [b, y]) => y - x || a.localeCompare(b));
  return <dl className="mt-4 space-y-3">
    {rows.map(([key, n]) => <div key={key} className="relative grid grid-cols-[1fr_auto] items-center gap-x-2 gap-y-1 text-sm">
      <dt>{labels[key]}</dt>
      <dd><Drill label={labels[key]} metric={prefix + key} className="underline decoration-dotted underline-offset-4 after:absolute after:inset-0">{number.format(n)}</Drill> <span className="inline-block w-16 text-right text-ink-subtle">{ratio(n, base)}</span></dd>
      <div aria-hidden="true" className="col-span-2 h-1.5 overflow-hidden rounded-full bg-tint">
        <div className="h-full rounded-full bg-accent-ink" style={{ width: base ? n * 100 / base + "%" : 0 }} />
      </div>
    </div>)}
  </dl>;
}

export function SearchReport({ data, ...view }: ViewProps & { data: SearchUsage }) {
  const { daily, sources, selections, results } = data;
  const first = daily[0]?.day;
  const opens = sum(sources);
  const searches = total(results.records) + total(results.courseware);
  const empty = results.records.empty + results.courseware.empty;
  const metrics: [string, string, string][] = [
    ["Search opens", number.format(opens), "search.open"], ["Unique staff", number.format(data.staff), "search.staff"],
    ["Suggestions used", number.format(selections.suggestion ?? 0), "search.select.suggestion"], ["No results", ratio(empty, searches), "search.empty"],
  ];
  return (
    <div className="@container tabular-nums">
      <Scope days={daily} notice={first === data.tracking_start ? "Tracking began " + date(first) + " (evening)" : undefined} />
      {!opens && !data.returns && !data.dismissed && !sum(selections) && !searches ? (
        <p role="status" className="border-t border-line py-10 text-center">No search activity recorded in this period.</p>
      ) : <>
        <Metrics metrics={metrics} />
        <Activity {...view} keys={["search.open", "search.staff"]} primary="Opens" secondary="Unique staff"
          days={daily.map(row => ({ day: row.day, count: row.opens, secondary: row.staff }))} />
        <div className="grid gap-7 py-6 @2xl:grid-cols-2 @2xl:gap-12">
          <div className="space-y-7">
            <section>
              <h2 className={heading}>Entry points</h2>
              <Breakdown prefix="search.open." counts={sources} labels={sourceNames} />
              <p className="mt-4 flex justify-between border-t border-line pt-3 text-sm">Reopened via Back
                <Drill metric="search.open.return" label="Reopened via Back" className="font-semibold underline decoration-dotted underline-offset-4">{number.format(data.returns)}</Drill>
              </p>
            </section>
            <section>
              <h2 className={heading}>No results</h2>
              <dl className="mt-2 divide-y divide-line text-sm">
                {Object.entries(results).map(([key, result]) => <div key={key} className="flex items-center justify-between gap-2 py-2">
                  <dt>{key === "records" ? "Records" : "Courseware"}</dt>
                  <dd>{total(result) ? <Drill label={key === "records" ? "Empty record searches" : "Empty courseware searches"}
                    metric={`search.results.${key}.empty`} className="underline decoration-dotted underline-offset-4">
                    {number.format(result.empty)} of {number.format(total(result))}
                  </Drill> : "No searches"}
                    <span className="inline-block w-16 text-right text-ink-subtle">{ratio(result.empty, total(result))}</span>
                  </dd>
                </div>)}
              </dl>
            </section>
          </div>
          <section>
            <h2 className={heading}>Selections</h2>
            {sum(selections) ? <Breakdown prefix="search.select." counts={Object.fromEntries(Object.entries(selections).filter(([, n]) => n > 0))} labels={selectionNames} />
              : <p className={note + " mt-3"}>No selections recorded.</p>}
            <p className="mt-5 flex items-center justify-between gap-2 border-t border-line pt-4 text-sm">Dismissals
              <Drill metric="search.dismissed" label="Dismissals" className="font-semibold underline decoration-dotted underline-offset-4">{number.format(data.dismissed)}</Drill>
            </p>
          </section>
        </div>
      </>}
    </div>
  );
}
