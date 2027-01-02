"use client";
import { useState, useMemo } from "react";
import { Search, X, HandCoins, ListFilter, Loader2 } from "lucide-react";
import { Input, Button, Select, Segmented } from "@/components/controls";
import { ALL_TUTORS, type TutorValue } from "@/components/selectors/TutorSelector";
import { useClassRoster } from "@/lib/hooks";
import type { RosterEnrollment } from "@/types";
import {
  groupLabels,
  studentCount,
  organiseClasses,
  rosterMatcher,
  hasUnpaidFees,
  type GroupOption,
  type SortOption,
  type SortDirection,
} from "@/lib/class-roster";
import { EnrollmentDetailPopover } from "@/components/enrollments/EnrollmentDetailPopover";
import { MyStudentsWeeklyGrid } from "./MyStudentsWeeklyGrid";
import { MyStudentsList } from "./MyStudentsList";
import styles from "./Roster.module.css";

type ViewProps = {
  tutorId: TutorValue;
  location: string;
  isMobile: boolean;
  mobileTab: "list" | "calendar";
  onMobileTabChange: (tab: "list" | "calendar") => void;
  activeGroups: GroupOption[];
  onGroupsChange: (keys: GroupOption[]) => void;
  sortOption: SortOption;
  onSortChange: (option: SortOption) => void;
  sortDirection: SortDirection;
  onSortDirectionChange: (direction: SortDirection) => void;
};

export function MyStudentsView({
  tutorId,
  location,
  isMobile,
  mobileTab,
  onMobileTabChange: setMobileTab,
  activeGroups: requestedGroups,
  onGroupsChange: setActiveGroups,
  sortOption,
  onSortChange: setSortOption,
  sortDirection,
  onSortDirectionChange: setSortDirection,
}: ViewProps) {
  const isAllTutors = tutorId === ALL_TUTORS;
  const { data: rows, isLoading, error, mutate } = useClassRoster(tutorId, location);
  const [term, search] = useState("");
  const [period, choose] = useState<"current" | "future">("current");
  const [unpaid, toggle] = useState(false);
  const [menu, open] = useState(false);
  const [highlight, mark] = useState<number | null>(null);
  const [selectedGroupKey, setSelectedGroupKey] = useState<string | null>(null);
  const [preview, setPreview] = useState<{ row: RosterEnrollment; point: { x: number; y: number } } | null>(null);
  const activeGroups = useMemo(
    () => requestedGroups.filter((key) => key !== "tutor" || isAllTutors),
    [requestedGroups, isAllTutors],
  );
  const found = useMemo(() => {
    const matches = rosterMatcher(term);
    return (rows ?? []).filter((row) => row.upcoming === (period === "future") && matches(row));
  }, [rows, term, period]);
  const unpaidRows = useMemo(() => found.filter(hasUnpaidFees), [found]);
  const groups = useMemo(
    () => organiseClasses(unpaid ? unpaidRows : found, activeGroups, sortOption, sortDirection),
    [found, unpaidRows, unpaid, activeGroups, sortOption, sortDirection],
  );
  const visible = useMemo(() => groups.flatMap(([, items]) => items), [groups]);
  const count = studentCount(visible);
  const options = (Object.keys(groupLabels) as GroupOption[]).filter((key) => key !== "tutor" || isAllTutors);
  const selected = useMemo(
    () =>
      new Set(
        selectedGroupKey
          ? groups.find(([key]) => key === selectedGroupKey)?.[1].map((e) => e.id)
          : highlight
            ? [highlight]
            : [],
      ),
    [groups, selectedGroupKey, highlight],
  );
  function reset() {
    mark(null);
    setSelectedGroupKey(null);
  }
  function detail(row: RosterEnrollment, event: React.MouseEvent) {
    mark(row.id);
    setSelectedGroupKey(null);
    setPreview({ row, point: { x: event.clientX, y: event.clientY } });
  }
  function refresh() {
    void mutate();
  }
  if (!tutorId) return <div className="text-center p-5">Choose a tutor to see their classes.</div>;
  if (isLoading)
    return (
      <div role="status" className="flex items-center justify-center p-8 gap-2">
        <Loader2 className="animate-spin h-5 w-5" />
        Loading students…
      </div>
    );
  if (error)
    return (
      <div role="alert" className="p-6 text-center">
        Couldn’t load classes.{" "}
        <Button size="sm" onClick={refresh}>
          Try again
        </Button>
      </div>
    );
  const filtered = !!term || unpaid;
  const empty = (
    <div role="status" className="p-6 text-center">
      <strong>
        {filtered ? "No matching classes" : period === "future" ? "No upcoming classes" : "No current classes"}
      </strong>
      {filtered && (
        <div className="mt-3">
          <Button
            size="sm"
            onClick={() => {
              search("");
              toggle(false);
              reset();
            }}
          >
            Clear filters
          </Button>
        </div>
      )}
    </div>
  );
  return (
    <div className={styles.roster} data-period={period}>
      <div className={styles.tools}>
        <div className={styles.lookup}>
          <Search size={15} />
          <Input
            aria-label="Search my students"
            size="sm"
            value={term}
            placeholder={isMobile ? "Name or ID" : "Name, ID, school or day"}
            onChange={(e) => {
              search(e.target.value);
              reset();
            }}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                search("");
                reset();
              }
            }}
          />
          {term && (
            <button
              aria-label="Clear search"
              onClick={() => {
                search("");
                reset();
              }}
            >
              <X size={15} />
            </button>
          )}
        </div>
        <Segmented
          label="Enrollment dates"
          className={styles.period}
          value={period}
          onChange={(v) => {
            choose(v);
            reset();
            toggle(false);
          }}
          options={[
            { value: "current", label: "Current" },
            { value: "future", label: "Upcoming" },
          ]}
        />
        <Button
          size="sm"
          className={styles.owed}
          disabled={!unpaid && !unpaidRows.length}
          aria-pressed={unpaid}
          onClick={() => {
            toggle(!unpaid);
            reset();
          }}
        >
          <HandCoins size={15} />
          Unpaid <span>{unpaidRows.length}</span>
        </Button>
        <div
          className={styles.organize}
          onKeyDown={(e) => {
            if (e.key === "Escape") open(false);
          }}
        >
          <Button size="sm" className={styles.organizeButton} aria-expanded={menu} onClick={() => open(!menu)}>
            <ListFilter size={16} />
            Group &amp; sort{activeGroups.length ? " (" + activeGroups.length + ")" : ""}
          </Button>
          {menu && (
            <>
              <button className="fixed inset-0 z-30" aria-label="Close groups" onClick={() => open(false)} />
              <div className={styles.choices}>
                <b>Sort by</b>{" "}
                <Select
                  aria-label="Sort by"
                  size="sm"
                  value={sortOption + "-" + sortDirection}
                  onChange={(e) => {
                    const [opt, dir] = e.target.value.split("-");
                    setSortOption(opt === "name" ? "name" : "student_id");
                    setSortDirection(dir === "asc" ? "asc" : "desc");
                  }}
                >
                  <option value="student_id-asc">ID ↑</option>
                  <option value="student_id-desc">ID ↓</option>
                  <option value="name-asc">Name A-Z</option>
                  <option value="name-desc">Name Z-A</option>
                </Select>
                <b>Group by</b>
                {options.map((k) => (
                  <label key={k}>
                    <input
                      type="checkbox"
                      checked={activeGroups.includes(k)}
                      onChange={() => {
                        reset();
                        setActiveGroups(
                          activeGroups.includes(k) ? activeGroups.filter((x) => x !== k) : [...activeGroups, k],
                        );
                      }}
                    />
                    {groupLabels[k]}
                  </label>
                ))}
                <Button size="sm" onClick={() => open(false)}>
                  Done
                </Button>
              </div>
            </>
          )}
        </div>
      </div>
      {isMobile && (
        <Segmented
          label="View"
          className={styles.switcher}
          value={mobileTab}
          onChange={setMobileTab}
          options={[
            { value: "list", label: "Students (" + count + ")" },
            { value: "calendar", label: "Weekly schedule" },
          ]}
        />
      )}
      <div className={styles.workspace}>
        {(!isMobile || mobileTab === "list") && (
          <section className={styles.rail}>
            {!isMobile && (
              <h3>
                {count} {count === 1 ? "student" : "students"}
                <span>
                  {visible.length} {visible.length === 1 ? "class" : "classes"}
                </span>
              </h3>
            )}

            {!visible.length ? (
              empty
            ) : (
              <MyStudentsList
                key={JSON.stringify([term, period, unpaid, activeGroups])}
                groups={groups}
                selected={selected}
                selectedGroup={selectedGroupKey}
                onGroup={(key) => {
                  mark(null);
                  setSelectedGroupKey(key === selectedGroupKey ? null : key);
                }}
                onOpen={detail}
                allTutors={isAllTutors}
              />
            )}
          </section>
        )}
        {(!isMobile || mobileTab === "calendar") && (
          <section className={styles.week}>
            {!isMobile && <h3>Weekly schedule</h3>}
            {visible.length ? (
              <MyStudentsWeeklyGrid
                enrollments={visible}
                onOpen={detail}
                selected={selected}
                groupSelected={!!selectedGroupKey}
                isMobile={isMobile}
                allTutors={isAllTutors}
                onStatusChange={refresh}
              />
            ) : (
              isMobile && empty
            )}
          </section>
        )}
      </div>
      {preview && (
        <EnrollmentDetailPopover
          enrollment={preview.row}
          isOpen
          onClose={() => setPreview(null)}
          clickPosition={preview.point}
          onStatusChange={refresh}
        />
      )}
    </div>
  );
}
