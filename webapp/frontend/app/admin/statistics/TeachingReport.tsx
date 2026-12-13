import { Drill } from "./Detail";
import { Activity, Metrics, Scope, date, heading, number, ratio, type ViewProps } from "./Activity";

export type TeachingUsage = {
  eligible: number;
  school_start: string | null;
  tracking_start: string | null;
  daily: { day: string; active: number; shown: number; expanded: number }[];
  actions: Record<string, number>;
  staff: Record<string, number>;
  sessions: Record<string, number>;
};

const features = {
  "lesson.open": "Lesson Mode opens",
  "courseware.preview": "Courseware previews",
  "courseware.assign": "Courseware assignments",
  "student.profile": "Student profile visits",
  "report.generated": "Report views",
  "search.open": "Search opens",
  "school_progress.expanded": "School Progress opens",
};
const coverage = {
  classwork: "Classwork assigned", homework: "Homework assigned", reviewed: "Homework reviewed",
  annotated: "Saved annotations", rated: "Performance rating", notes: "Session notes",
};
const questions = {
  blind: "No topic recorded", split: "Classes on different topics",
  stale: "Older information", routine: "Routine check",
};
const count = (n: number) => number.format(n);

function Adoption({ data }: { data: TeachingUsage }) {
  return <section className="py-5">
    <h2 className={heading}>Feature adoption</h2>
    <table className="mt-3 w-full text-right text-sm">
      <thead className="text-ink-subtle"><tr>
        <th className="py-2 text-left">Feature</th><th className="pl-2">Actions</th><th className="pl-3"><Drill metric="eligible" label="Teaching roster" staff className="underline decoration-dotted underline-offset-4">Staff</Drill></th><th className="pl-2">Share</th>
      </tr></thead>
      <tbody>{Object.entries(features).map(([key, label]) => <tr key={key} className="border-t border-line">
        <th scope="row" className="py-3 text-left font-normal">{label}</th>
        <td className="pl-2"><Drill label={label} metric={key} className="py-2 underline decoration-dotted underline-offset-4">{count(data.actions[key])}</Drill></td>
        <td className="pl-2"><Drill label={label} metric={key} staff className="py-2 font-medium text-accent-ink underline underline-offset-4">{count(data.staff[key])}</Drill></td>
        <td className="pl-2 @xl:w-1/4">
          <div className="flex items-center justify-end gap-3">
            <div aria-hidden className="hidden h-1.5 grow overflow-hidden rounded-full bg-tint @xl:block">
              <div className="h-full rounded-full bg-accent-ink" style={{ width: (data.eligible ? data.staff[key] / data.eligible : 0) * 100 + "%" }} />
            </div>
            <span className="@xl:w-14">{ratio(data.staff[key], data.eligible)}</span>
          </div>
        </td>
      </tr>)}</tbody>
    </table>
  </section>;
}

function Lessons({ sessions }: { sessions: TeachingUsage["sessions"] }) {
  const base = sessions.attended;
  if (!base) return <p role="status" className="border-t border-line py-10 text-center">No attended sessions in this period.</p>;
  return <>
    <Metrics metrics={[
      ["Attended sessions", count(base), "attended"], ["With classwork", ratio(sessions.classwork, base), "classwork"],
      ["With homework", ratio(sessions.homework, base), "homework"], ["With annotations", ratio(sessions.annotated, base), "annotated"],
    ]} />
    <section className="py-6">
      <h2 className={heading}>Lesson coverage</h2>
      <dl className="mt-6 grid gap-x-12 gap-y-6 @2xl:grid-cols-2">
        {Object.entries(coverage).map(([key, label]) => <div key={key} className="relative grid grid-cols-[1fr_auto] gap-2 text-sm">
          <dt><Drill metric={key} label={label} className="text-left after:absolute after:inset-0">{label} ›</Drill></dt><dd>{count(sessions[key])} <span className="inline-block w-16 text-right text-ink-subtle">{ratio(sessions[key], base)}</span></dd>
          <div aria-hidden className="col-span-2 h-2 rounded-full bg-tint">
            <div className="h-full rounded-full bg-accent-ink" style={{ width: sessions[key] / base * 100 + "%" }} />
          </div>
        </div>)}
      </dl>
    </section>
  </>;
}

export function TeachingReport({ section, data, ...view }: ViewProps & {
  section: "Overview" | "Teaching" | "School Progress"; data: TeachingUsage;
}) {
  const { daily, actions, staff, sessions, tracking_start: first } = data;
  const active = daily.filter(row => first && row.day >= first);
  const schoolDays = daily.filter(row => data.school_start && row.day >= data.school_start);
  const progress = (key: string) => count(actions["school_progress." + key]);
  const notice = section === "Teaching" ? undefined
    : !first ? "Awaiting activity data"
    : first <= daily[0].day ? undefined
    : section === "Overview" ? "Activity since " + date(first) : "Limited worksheet and topic history";
  return <div className="@container tabular-nums">
    <Scope days={daily} notice={notice} />
    {section === "Teaching" ? <Lessons sessions={sessions} /> : section === "Overview" ? <>
      <Metrics metrics={[
        ["Active teaching staff", count(staff["staff.active"]) + " / " + count(data.eligible), "staff.active"],
        ["Attended sessions", count(sessions.attended), "attended"], ["Lesson Mode opens", count(actions["lesson.open"]), "lesson.open"],
        ["Search opens", count(actions["search.open"]), "search.open"],
      ]} />
      {active.length > 0 && <Activity {...view} keys={["staff.active"]} primary="Active teaching staff"
        days={active.map(row => ({ day: row.day, count: row.active }))} />}
      <Adoption data={data} />
    </> : <>
      <Metrics metrics={[
        ["Panel shown", progress("shown"), "school_progress.shown"], ["Panel expanded", progress("expanded"), "school_progress.expanded"],
        ["Worksheets selected", progress("worksheet"), "school_progress.worksheet"], ["Topics confirmed", progress("confirmed"), "school_progress.confirmed"],
      ]} />
      {schoolDays.length ? <Activity {...view} keys={["school_progress.shown", "school_progress.expanded"]} primary="Shown" secondary="Expanded"
        days={schoolDays.map(row => ({ day: row.day, count: row.shown, secondary: row.expanded }))} />
        : <p role="status" className="py-5">No panel views recorded yet.</p>}
      <section className="py-5">
        <h2 className={heading}>Prompt reasons</h2>
        <dl className="mt-3 grid gap-x-12 @2xl:grid-cols-2">
          {Object.entries(questions).map(([key, label]) => <div key={key} className="flex justify-between border-b border-line py-3 text-sm">
            <dt>{label}</dt><dd><Drill label={label} metric={"school_progress.asked." + key} className="underline decoration-dotted underline-offset-4">{progress("asked." + key)}</Drill></dd>
          </div>)}
        </dl>
        <p className="mt-4 flex justify-between text-sm">“Not sure” replies <Drill label="“Not sure” replies" metric="school_progress.answered_unsure" className="font-semibold underline decoration-dotted underline-offset-4">{progress("answered_unsure")}</Drill></p>
      </section>
    </>}
  </div>;
}
