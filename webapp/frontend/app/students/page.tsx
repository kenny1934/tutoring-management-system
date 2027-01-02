"use client";

import React, { useEffect, useState, useMemo, useRef, memo } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useStudents, useCalendarEvents, useStudentSessions, usePageTitle, useTutors } from "@/lib/hooks";
import { useIsMobile } from "@/hooks/useIsMobile";

import { useLocation } from "@/contexts/LocationContext";
import { useAuth } from "@/contexts/AuthContext";
import type { Student, StudentFilters } from "@/types";
import Link from "next/link";
import { getDisplayPaymentStatus } from '@/lib/enrollment-utils';
import { PaymentStatusBadge } from '@/components/payments/PaymentStatusBadge';
import { Badge } from "@/components/controls";
import { groupStudentSessions, isHiddenSession, sessionLocalTime } from "@/lib/student-session-order";
import {
  Users,
  Check,
  ChevronDown,
  Eye,
  Search,
  ExternalLink,
  ChevronLeft,
  ChevronRight,
  X,
  Calendar,
  User,
  Plus,
  SlidersHorizontal,
} from "lucide-react";
import { PageSurface } from "@/components/layout/PageSurface";
import { StickyNote } from "@/lib/design-system";
import { motion } from "framer-motion";
import { cn } from "@/lib/utils";
import {
  useFloating,
  autoUpdate,
  offset,
  flip,
  shift,
  useDismiss,
  useInteractions,
  FloatingPortal,
  FloatingFocusManager,
} from "@floating-ui/react";
import { useAsSheet, usePopoverSheet, PopoverShell, fitToScreen } from "@/hooks/usePopoverSheet";
import { studentsAPI } from "@/lib/api";
import type { ParticipationFilter, CalendarEvent } from "@/types";
import { TutorSelector, ALL_TUTORS, type TutorValue } from "@/components/selectors/TutorSelector";
import { parseStudentSearch, groupLabels, type GroupOption } from "@/lib/class-roster";
import { MyStudentsView } from "@/components/students/MyStudentsView";

import { AddStudentModal } from "@/components/students/AddStudentModal";
import { GradeBadge } from "@/components/ui/grade-label";
import { Button, IconButton, Input, PageHeader, Select, Segmented } from "@/components/controls";

import toolbarStyles from "./StudentsToolbar.module.css";

// Key for storing scroll position
const SCROLL_POSITION_KEY = "students-list-scroll-position";
const STUDENTS_PER_PAGE = 50;
const EMPTY_STUDENTS: Student[] = [];

export default function StudentsPage() {
  usePageTitle("Students");

  const router = useRouter();
  const searchParams = useSearchParams();
  const { selectedLocation } = useLocation();
  const { isAdmin } = useAuth();

  // Initialize state from URL params
  const [searchInput, setSearchInput] = useState(searchParams.get("search") || "");
  const [searchTerm, setSearchTerm] = useState(searchInput.trim());
  const [grades, setGrades] = useState(() => searchParams.getAll("grade").filter(Boolean));
  const [schools, setSchools] = useState(() => searchParams.getAll("school").filter(Boolean));
  const [currentTutor, setCurrentTutor] = useState(() => Number(searchParams.get("current_tutor_id")) || null);
  const [tutorIdFilter, setTutorIdFilter] = useState<number | null>(() => {
    const v = searchParams.get("tutor_id");
    return v ? parseInt(v, 10) : null;
  });
  const [langStreamFilter, setLangStreamFilter] = useState<string>(searchParams.get("lang_stream") || "");
  const [status, setStatus] = useState<ParticipationFilter | "">(() => {
    const v = searchParams.get("participation");
    return v === "Active" || v === "Paused" || v === "Terminated" ? v : "";
  });
  const [academic, setAcademic] = useState(searchParams.get("academic_stream") || "");
  const resetPage = () => setCurrentPage(1);
  const [sortOption, setSortOption] = useState(searchParams.get("sort") || "id_desc");
  const [currentPage, setCurrentPage] = useState(() => {
    const page = searchParams.get("page");
    return Math.max(1, Number.parseInt(page ?? "", 10) || 1);
  });
  const isMobile = useIsMobile();
  const narrowSearch = useIsMobile(380);
  const [filtersOpen, setFiltersOpen] = useState(false);

  // View mode state: 'all' (default student list) or 'my' (tutor's students)
  const [viewMode, setViewMode] = useState<"all" | "my">(() => {
    const view = searchParams.get("view");
    return view === "my" ? "my" : "all";
  });
  const [selectedTutorId, setSelectedTutorId] = useState<TutorValue>(() => {
    const tutor = searchParams.get("tutor");
    if (tutor === "all") return ALL_TUTORS;
    return tutor ? parseInt(tutor) : null;
  });

  // My Students view state (persisted to URL)
  const [myMobileTab, setMyMobileTab] = useState<"list" | "calendar">(() => {
    const tab = searchParams.get("tab");
    return tab === "calendar" ? "calendar" : "list";
  });
  const [myGroups, setMyGroups] = useState<GroupOption[]>(() => {
    const groups = searchParams.get("groups");
    return groups ? groups.split(",").filter((key): key is GroupOption => Object.hasOwn(groupLabels, key)) : [];
  });
  const [mySort, setMySort] = useState<"student_id" | "name">(() => {
    const sort = searchParams.get("mysort");
    return sort === "name" ? "name" : "student_id";
  });
  const [mySortDirection, setMySortDirection] = useState<"asc" | "desc">(() => {
    const dir = searchParams.get("mydir");
    return dir === "desc" ? "desc" : "asc";
  });

  // School options
  const [allSchools, setAllSchools] = useState<string[]>([]);
  const searchRef = useRef<HTMLInputElement>(null);

  const [preview, setPreview] = useState<{ student: Student; anchor: HTMLButtonElement } | null>(null);

  // Add Student modal state
  const [addStudentModalOpen, setAddStudentModalOpen] = useState(false);

  const scrollContainerRef = useRef<HTMLDivElement>(null);

  // Fetch school choices once
  useEffect(() => {
    const fetchSchools = async () => {
      try {
        const schools = await studentsAPI.getSchools();
        setAllSchools(schools);
      } catch {
        // Silently fail - school autocomplete is non-critical
      }
    };
    fetchSchools();
  }, []);

  const [composing, setComposing] = useState(false);
  const searchPending = searchInput.trim() !== searchTerm;

  function applySearch(value: string) {
    setSearchTerm(value.trim());
    setCurrentPage(1);
  }

  function clearSearch() {
    setSearchInput("");
    applySearch("");
    searchRef.current?.focus();
  }

  useEffect(() => {
    if (composing || !searchPending || viewMode !== "all") return;
    const timer = setTimeout(() => applySearch(searchInput), 280);
    return () => clearTimeout(timer);
  }, [searchInput, searchPending, composing, viewMode]);

  const [sortBy, sortOrder] = useMemo(() => {
    const [field, order] = sortOption.split("_") as [string, "asc" | "desc"];
    return [field, order];
  }, [sortOption]);

  // Keep the original input in the URL. Only the lookup uses the normalised form.
  const { lookup, idBranch } = parseStudentSearch(searchTerm);

  // Build filters for SWR hook
  const filters: StudentFilters = useMemo(
    () => ({
      search: lookup || undefined,
      id_branch: idBranch,
      rank_id_matches: !idBranch && /^\d+$/.test(lookup) ? true : undefined,
      grade: grades.length === 1 ? grades[0] : undefined,
      grades: grades.length > 1 ? grades : undefined,
      school: schools.length === 1 ? schools[0] : undefined,
      schools: schools.length > 1 ? schools : undefined,
      include_overview: viewMode === "all",
      participation: status || undefined,
      academic_stream: academic || undefined,
      current_tutor_id: currentTutor ?? undefined,
      tutor_id: tutorIdFilter ?? undefined,

      location: selectedLocation !== "All Locations" ? selectedLocation : undefined,

      lang_stream: langStreamFilter || undefined,
      sort_by: sortBy,
      sort_order: sortOrder,
      // Look ahead one row so a full final page does not lead to an empty one.
      limit: STUDENTS_PER_PAGE + 1,
      offset: (currentPage - 1) * STUDENTS_PER_PAGE,
    }),
    [
      lookup,
      idBranch,
      grades,
      schools,
      status,
      academic,
      currentTutor,
      viewMode,
      tutorIdFilter,
      langStreamFilter,
      selectedLocation,
      sortBy,
      sortOrder,
      currentPage,
    ],
  );

  // Resolve a display name for the tutor chip; falls back to id if tutors haven't loaded.
  const { data: allTutors } = useTutors();
  const tutorFilterName = useMemo(() => {
    if (!tutorIdFilter) return null;
    return allTutors?.find((t) => t.id === tutorIdFilter)?.tutor_name ?? null;
  }, [allTutors, tutorIdFilter]);

  // SWR hook for data fetching
  const { data: studentData, error, isLoading: loading } = useStudents(filters, { keepPreviousData: false });
  const students = useMemo(() => studentData?.slice(0, STUDENTS_PER_PAGE) ?? EMPTY_STUDENTS, [studentData]);

  // Categorize students by match type when searching
  const groups = useMemo(() => {
    if (!lookup) return [{ label: "", rows: students }];

    const term = lookup.toLowerCase();
    const exactIds: Student[] = [];
    const byId: Student[] = [];
    const byPhone: Student[] = [];
    const byName: Student[] = [];

    students.forEach((student) => {
      // Priority: ID > Phone > Name
      if (student.school_student_id === term) {
        exactIds.push(student);
      } else if (student.school_student_id?.toLowerCase().includes(term)) {
        byId.push(student);
      } else if (
        student.phone?.toLowerCase().includes(term) ||
        student.contacts?.some((c) => c.phone?.toLowerCase().includes(term))
      ) {
        byPhone.push(student);
      } else {
        byName.push(student);
      }
    });

    return [
      { label: "Student ID", rows: exactIds },
      { label: exactIds.length ? "Other IDs" : "Student ID", rows: byId },
      { label: "Phone", rows: byPhone },
      { label: "Name", rows: byName },
    ].filter((group) => group.rows.length);
  }, [students, lookup]);

  // Sync state to URL
  useEffect(() => {
    const params = new URLSearchParams();
    if (viewMode === "my") {
      params.set("view", "my");
      if (selectedTutorId === ALL_TUTORS) {
        params.set("tutor", "all");
      } else if (selectedTutorId) {
        params.set("tutor", selectedTutorId.toString());
      }
      if (myMobileTab === "calendar") params.set("tab", "calendar");
      if (myGroups.length > 0) params.set("groups", myGroups.join(","));
      if (mySort !== "student_id") params.set("mysort", mySort);
      if (mySortDirection !== "asc") params.set("mydir", mySortDirection);
    } else {
      // Only include filters for "all" view
      if (searchTerm) params.set("search", searchTerm);
      grades.forEach((v) => params.append("grade", v));
      schools.forEach((v) => params.append("school", v));
      if (currentTutor) params.set("current_tutor_id", String(currentTutor));
      if (status) params.set("participation", status);
      if (academic) params.set("academic_stream", academic);
      if (tutorIdFilter) params.set("tutor_id", tutorIdFilter.toString());
      if (langStreamFilter) params.set("lang_stream", langStreamFilter);
      if (sortOption !== "id_desc") params.set("sort", sortOption);
      if (currentPage > 1) params.set("page", currentPage.toString());
    }

    const query = params.toString();
    router.replace(`/students${query ? `?${query}` : ""}`, { scroll: false });
  }, [
    searchTerm,
    grades,
    schools,
    currentTutor,
    status,
    academic,
    tutorIdFilter,
    langStreamFilter,
    sortOption,
    currentPage,
    viewMode,
    selectedTutorId,
    myMobileTab,
    myGroups,
    mySort,
    mySortDirection,
    router,
  ]);

  // My students has a separate tutor selector.
  useEffect(() => {
    if (viewMode !== "my") return;
    if (tutorIdFilter !== null) setTutorIdFilter(null);
    setFiltersOpen(false);
    setCurrentTutor(null);
    if (langStreamFilter) setLangStreamFilter("");
  }, [viewMode, tutorIdFilter, langStreamFilter]);

  const previousLocation = useRef(selectedLocation);
  useEffect(() => {
    if (previousLocation.current !== selectedLocation) {
      previousLocation.current = selectedLocation;
      setCurrentPage(1);
    }
  }, [selectedLocation]);

  // Restore only the same list. Avoid storing names, search terms or phone numbers.
  const listKey = JSON.stringify([
    selectedLocation,
    currentPage,
    sortOption,
    groups.map((group) => group.rows.map((student) => student.id)),
  ]);
  useEffect(() => {
    setPreview(null);
    if (viewMode !== "all") return;
    if (scrollContainerRef.current) scrollContainerRef.current.scrollTop = 0;
  }, [filters, viewMode]);

  useEffect(() => {
    if (viewMode !== "all" || !studentData || error || searchPending) return;
    const saved = sessionStorage.getItem(SCROLL_POSITION_KEY);
    if (!saved) return;
    sessionStorage.removeItem(SCROLL_POSITION_KEY);
    const [position, key] = saved.split("|");
    if (key === listKey && scrollContainerRef.current) {
      scrollContainerRef.current.scrollTop = Number(position);
    }
  }, [listKey, viewMode, studentData, error, searchPending]);

  const saveScrollPosition = () => {
    if (scrollContainerRef.current) {
      sessionStorage.setItem(SCROLL_POSITION_KEY, scrollContainerRef.current.scrollTop + "|" + listKey);
    }
  };

  const hasMorePages = (studentData?.length ?? 0) > STUDENTS_PER_PAGE;
  const activeFilters = [
    {
      key: "currentTutor",
      label: currentTutor
        ? (allTutors?.find((t) => t.id === currentTutor)?.tutor_name ?? "Tutor #" + currentTutor)
        : "",
      clear: () => setCurrentTutor(null),
    },
    ...grades.map((label) => ({
      key: "grade" + label,
      label,
      clear: () => setGrades((g) => g.filter((v) => v !== label)),
    })),
    ...schools.map((label) => ({
      key: "school" + label,
      label,
      clear: () => setSchools((g) => g.filter((v) => v !== label)),
    })),
    { key: "participation", label: status, clear: () => setStatus("") },
    { key: "academic", label: academic, clear: () => setAcademic("") },
    {
      key: "tutor",
      label: tutorIdFilter ? (tutorFilterName ?? "Tutor #" + tutorIdFilter) : "",
      clear: () => setTutorIdFilter(null),
    },
    {
      key: "stream",
      label: langStreamFilter ? (langStreamFilter === "C" ? "Chinese" : "English") : "",
      clear: () => setLangStreamFilter(""),
    },
  ].filter((item) => item.label);
  // Grade and School are inside Filters only on mobile. Counting them again
  // on desktop resizes the toolbar and moves the open list under the pointer.
  const panelFilterCount = isMobile ? activeFilters.length : activeFilters.length - grades.length - schools.length;
  function clearFilters() {
    activeFilters.forEach((item) => item.clear());
    setCurrentPage(1);
  }
  // The header sticks to the top while the list scrolls under it, so
  // surface-bar puts the page's colour behind it (or a strip of paper on the
  // wood desk) or the cards would show through.
  const toolbarStickyClasses = cn(
    "top-0 z-30 surface-bar pt-1",
    filtersOpen ? "relative md:sticky" : "sticky",
  );

  const listPlaceholder =
    error && !searchPending ? (
      <div role="alert" className="flex justify-center p-8">
        <StickyNote variant="pink" size="lg" showTape={true}>
          <div className="text-center">
            <p className="text-lg font-bold text-red-600 dark:text-red-400 mb-2">Oops!</p>
            <p className="text-sm text-gray-900 dark:text-gray-100">
              Error: {error instanceof Error ? error.message : "Failed to load students"}
            </p>
          </div>
        </StickyNote>
      </div>
    ) : searchPending || (loading && studentData === undefined) ? (
      <div role="status">
        <span className="sr-only">Loading students...</span>
        <div className="space-y-2">
          {[1, 2, 3, 4, 5, 6].map((i) => (
            <div
              key={i}
              className={cn(
                "flex rounded-lg overflow-hidden bg-card border border-line",
                !isMobile && "paper-texture",
              )}
            >
              <div className="flex-1 p-3 space-y-2">
                <div className="flex items-center gap-2">
                  <div className="h-4 w-14 bg-tint rounded animate-pulse" />
                  <div className="h-5 w-32 bg-tint rounded animate-pulse" />
                </div>
                <div className="h-3 w-20 bg-tint rounded animate-pulse" />
              </div>
              <div className="w-10 sm:w-12 bg-tint animate-pulse" />
            </div>
          ))}
        </div>
      </div>
    ) : null;

  return (
    <PageSurface fullHeight>
      <div
        ref={scrollContainerRef}
        className={cn("flex-1", viewMode === "my" ? "flex flex-col overflow-hidden" : "overflow-y-auto")}
      >
        <div
          className={cn("flex flex-col gap-2 sm:gap-3 p-4 sm:p-6 xl:p-8", viewMode === "my" && "flex-1 min-h-0")}
        >
          {/* Compact Toolbar */}
          <div className={toolbarStickyClasses}>
            <PageHeader
              icon={Users}
              title="Students"
              className={toolbarStyles.header}
              actions={
                <Button
                  variant="primary"
                  size="sm"
                  icon={Plus}
                  onClick={() => setAddStudentModalOpen(true)}
                  disabled={!isAdmin}
                  aria-label="Add student"
                  className={toolbarStyles.addStudent}
                  title={!isAdmin ? "Admin access required" : undefined}
                >
                  <span className="hidden sm:inline">Add student</span>
                </Button>
              }
            >
              <div className={toolbarStyles.controls} data-view={viewMode}>
                {/* View Toggle */}
                <Segmented
                  appearance="expressive"
                  label="Which students"
                  className={toolbarStyles.viewSwitch}
                  value={viewMode}
                  onChange={setViewMode}
                  options={[
                    { value: "all", label: "All" },
                    { value: "my", label: "My students" },
                  ]}
                />

                {/* Tutor Selector - only in "My Students" view */}
                {viewMode === "my" && (
                  <div className={toolbarStyles.tutor}>
                    <TutorSelector
                      value={selectedTutorId}
                      onChange={setSelectedTutorId}
                      location={selectedLocation}
                      allowClear
                      showAllTutors
                    />
                  </div>
                )}

                {/* Filters - only in "All" view */}
                {viewMode === "all" && (
                  <div className={toolbarStyles.allControls}>
                    {/* Search Input */}
                    <div className={cn("relative", toolbarStyles.search)}>
                      <Search className="absolute left-2 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-500 pointer-events-none" />
                      <Input
                        size="sm"
                        type="text"
                        ref={searchRef}
                        placeholder={isAdmin && !narrowSearch ? "Name, ID or phone" : "Name or ID"}
                        enterKeyHint="search"
                        autoCapitalize="none"
                        autoCorrect="off"
                        spellCheck={false}
                        aria-label="Search students"
                        value={searchInput}
                        onChange={(e) => setSearchInput(e.target.value)}
                        onCompositionStart={() => setComposing(true)}
                        onCompositionEnd={() => setComposing(false)}
                        onKeyDown={(event) => {
                          if (composing || event.nativeEvent.isComposing) return;
                          if (event.key === "Enter") applySearch(searchInput);
                          if (event.key === "Escape") clearSearch();
                        }}
                        className={searchInput ? "pl-8 pr-9" : "pl-8"}
                      />
                      {searchInput && (
                        <button className={toolbarStyles.clear} aria-label="Clear search" onClick={clearSearch}>
                          <X size={16} />
                        </button>
                      )}
                    </div>

                    <Button
                      size="sm"
                      icon={SlidersHorizontal}
                      className={toolbarStyles.expand}
                      aria-label={
                        (isMobile ? "Filters" : "More filters") +
                        (panelFilterCount ? " (" + panelFilterCount + " active)" : "")
                      }
                      aria-expanded={filtersOpen}
                      aria-controls="student-list-filters"
                      onClick={() => setFiltersOpen(!filtersOpen)}
                    >
                      {isMobile ? "Filters" : "More filters"}
                      {panelFilterCount > 0 && <span className={toolbarStyles.counter}>{panelFilterCount}</span>}
                    </Button>
                    <div id="student-list-filters" className={toolbarStyles.filters} data-open={filtersOpen}>
                      <Pick
                        label="Grade"
                        options={["F1", "F2", "F3", "F4", "F5", "F6"]}
                        values={grades}
                        change={(v) => {
                          setGrades(v);
                          resetPage();
                        }}
                      />
                      <Pick
                        label="School"
                        options={allSchools}
                        values={schools}
                        change={(v) => {
                          setSchools(v);
                          resetPage();
                        }}
                      />
                      {/* Sort Dropdown */}
                      <div className={toolbarStyles.sort}>
                        <Select
                          size="sm"
                          aria-label="Sort by"
                          value={sortOption}
                          onChange={(e) => {
                            setSortOption(e.target.value);
                            setCurrentPage(1);
                          }}
                        >
                          <option value="id_desc">Newest</option>
                          <option value="id_asc">Oldest</option>
                          <option value="name_asc">Name A-Z</option>
                          <option value="name_desc">Name Z-A</option>
                          <option value="school_asc">School A-Z</option>
                        </Select>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            </PageHeader>
            {viewMode === "all" && filtersOpen && (
              <div className={toolbarStyles.panel}>
                <div className={toolbarStyles.parts}>
                  <span>Participation</span>
                  <Segmented
                    label="Participation"
                    value={status || "All"}
                    onChange={(v) => {
                      setStatus(v === "All" ? "" : v);
                      resetPage();
                    }}
                    options={(["All", "Active", "Paused", "Terminated"] as const).map((value) => ({
                      value,
                      label: value,
                    }))}
                  />
                </div>
                <label>
                  Current tutor
                  <Select
                    size="sm"
                    aria-label="Current tutor"
                    value={currentTutor ?? ""}
                    onChange={(e) => {
                      setTutorIdFilter(null);
                      setCurrentTutor(+e.target.value || null);
                      resetPage();
                    }}
                  >
                    <option value="">All tutors</option>
                    {allTutors?.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.tutor_name}
                      </option>
                    ))}
                  </Select>
                </label>
                <label>
                  Language stream
                  <Select
                    size="sm"
                    aria-label="Language stream"
                    value={langStreamFilter}
                    onChange={(e) => {
                      setLangStreamFilter(e.target.value);
                      resetPage();
                    }}
                  >
                    <option value="">All</option>
                    <option value="C">Chinese</option>
                    <option value="E">English</option>
                  </Select>
                </label>
                <label>
                  Academic stream
                  <Select
                    size="sm"
                    aria-label="Academic stream"
                    value={academic}
                    onChange={(e) => {
                      setAcademic(e.target.value);
                      resetPage();
                    }}
                  >
                    <option value="">All</option>
                    {["Arts", "Science", "Commerce"].map((v) => (
                      <option key={v}>{v}</option>
                    ))}
                  </Select>
                </label>
              </div>
            )}

            {viewMode === "all" && activeFilters.length > 0 && (
              <div className={toolbarStyles.chips}>
                {activeFilters.map(({ key, label, clear }) => (
                  <button
                    key={key}
                    onClick={() => {
                      clear();
                      setCurrentPage(1);
                    }}
                    aria-label={"Remove " + label}
                  >
                    <span>{label}</span>
                    <X size={14} />
                  </button>
                ))}
                {activeFilters.length > 1 && (
                  <button className={toolbarStyles.reset} onClick={clearFilters}>
                    Clear filters
                  </button>
                )}
              </div>
            )}
          </div>

          {/* All Students View */}
          {viewMode === "all" &&
            (listPlaceholder ?? (
              <>
                {/* Student Cards */}
                {students.length === 0 ? (
                  <div
                    role="status"
                    className="flex flex-col items-center gap-3 py-12 text-center break-words [overflow-wrap:anywhere]"
                  >
                    <Search size={24} className="text-ink-subtle" />
                    <strong>{searchTerm ? "No matches for “" + searchTerm + "”" : "No students found"}</strong>
                    {activeFilters.length === 1 ? (
                      <Button onClick={clearFilters}>Clear filters</Button>
                    ) : searchTerm && !activeFilters.length ? (
                      <Button onClick={clearSearch}>Show all students</Button>
                    ) : null}
                  </div>
                ) : (
                  <div className={toolbarStyles.results}>
                    {groups.map(({ label, rows }) => (
                      <section key={label}>
                        {label && (
                          <h2 className={toolbarStyles.heading}>
                            {label} <span>{rows.length}</span>
                          </h2>
                        )}
                        <div className={toolbarStyles.group}>
                          {rows.map((student) => (
                            <StudentRow
                              key={student.id}
                              student={student}
                              saveScrollPosition={saveScrollPosition}
                              isSelected={preview?.student.id === student.id}
                              onClick={(e) => {
                                const anchor = e.currentTarget;
                                setPreview((current) => (current?.anchor === anchor ? null : { student, anchor }));
                              }}
                            />
                          ))}
                        </div>
                      </section>
                    ))}
                  </div>
                )}

                {/* Student Detail Popover (rendered at page level for correct positioning) */}
                {preview && (
                  <StudentDetailPopover
                    key={preview.student.id}
                    student={preview.student}
                    anchor={preview.anchor}
                    onClose={() => setPreview(null)}
                    isMobile={isMobile}
                    saveScrollPosition={saveScrollPosition}
                  />
                )}

                {/* Pagination */}
                {(currentPage > 1 || hasMorePages) && (
                  <motion.div
                    initial={{ opacity: 0, y: 20 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ delay: 0.3, duration: 0.3 }}
                    className="flex items-center justify-center gap-2 sm:gap-4 py-4"
                  >
                    <Button
                      icon={ChevronLeft}
                      onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                      disabled={currentPage === 1}
                    >
                      Previous
                    </Button>

                    <span className="text-sm text-gray-600 dark:text-gray-400">Page {currentPage}</span>

                    <Button onClick={() => setCurrentPage((p) => p + 1)} disabled={!hasMorePages}>
                      Next
                      <ChevronRight className="h-4 w-4 flex-shrink-0 text-ink-subtle" aria-hidden="true" />
                    </Button>
                  </motion.div>
                )}
              </>
            ))}

          {/* My Students View */}
          {viewMode === "my" && (
            <div className="flex-1 min-h-0 flex flex-col">
              <MyStudentsView
                key={JSON.stringify([selectedTutorId, selectedLocation])}
                tutorId={selectedTutorId}
                location={selectedLocation}
                isMobile={isMobile}
                mobileTab={myMobileTab}
                onMobileTabChange={setMyMobileTab}
                activeGroups={myGroups}
                onGroupsChange={setMyGroups}
                sortOption={mySort}
                onSortChange={setMySort}
                sortDirection={mySortDirection}
                onSortDirectionChange={setMySortDirection}
              />
            </div>
          )}
        </div>
      </div>

      {/* Add Student Modal */}
      <AddStudentModal
        isOpen={addStudentModalOpen}
        onClose={() => setAddStudentModalOpen(false)}
        onSuccess={(student) => {
          // Navigate to the new student's detail page
          router.push(`/students/${student.id}`);
        }}
      />
    </PageSurface>
  );
}

// Rich popover content component
// The header sits apart from the rest, because on a phone the sheet keeps it
// at the top as the handle that pulls the sheet down.
function RichPopoverHeader({ student, onClose }: { student: Student; onClose: () => void }) {
  return (
    <div className="flex items-center justify-between px-4 py-3 border-b border-[#d4a574]/30">
      <div className="flex items-center gap-2">
        <div className="h-8 w-8 rounded-full bg-primary/20 flex items-center justify-center">
          <Users className="h-4 w-4 text-accent-ink" />
        </div>
        <div>
          <h3 className="font-bold text-gray-900 dark:text-gray-100 text-sm">{student.student_name}</h3>
          <p className="text-xs text-gray-500 font-mono">{student.school_student_id || `#${student.id}`}</p>
        </div>
      </div>
      <IconButton
        label="Close"
        icon={X}
        size="sm"
        onClick={(e) => {
          e.stopPropagation();
          onClose();
        }}
      />
    </div>
  );
}

function RichPopoverContent({
  student,
  saveScrollPosition,
}: {
  student: Student;
  saveScrollPosition: () => void;
}) {
  // Use SWR hooks for caching (data persists between popover opens)

  const {
    data: recentSessions = [],
    isLoading: loading,
    error: sessionError,
  } = useStudentSessions(student.id, "all");
  const { data: calendarEvents = [] } = useCalendarEvents(30);

  const now = sessionLocalTime();
  const classes = student.overview?.classes ?? [];
  const unavailable = loading ? "Loading…" : sessionError ? "Lessons unavailable" : null;

  // Filter upcoming tests for this student's school/grade
  const upcomingTests = useMemo(() => {
    const filtered = calendarEvents.filter((event: CalendarEvent) => {
      const schoolMatch = !event.school || event.school === student.school;
      const gradeMatch = !event.grade || event.grade === student.grade;
      return (
        schoolMatch &&
        gradeMatch &&
        event.start_date >= now.slice(0, 10) &&
        (!event.academic_stream || event.academic_stream === student.academic_stream)
      );
    });
    return filtered.sort((a, b) => a.start_date.localeCompare(b.start_date)).slice(0, 3);
  }, [calendarEvents, student.school, student.grade, student.academic_stream, now]);

  const { upcoming, past } = groupStudentSessions(recentSessions, now);
  const next = upcoming[0];
  const last = past.find(
    (e) => !isHiddenSession(e) && ["Attended", "Attended (Make-up)"].includes(e.session_status),
  );
  const when = (value: string) =>
    new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short" }).format(
      new Date(value + "T12:00:00"),
    );
  const contact = student.phone;
  return (
    <>
      <div className={toolbarStyles.overview}>
        <div className={toolbarStyles.info}>
          <GradeBadge
            grade={student.grade}
            langStream={student.lang_stream}
            className="px-1.5 py-0.5 text-xs rounded text-gray-800"
          />
          <span>{student.school}</span>
          {student.academic_stream && <span>{student.academic_stream}</span>}
          <State status={student.overview?.participation} />
        </div>
        <section className={toolbarStyles.next}>
          <h4>
            <Calendar size={15} />
            Next lesson
          </h4>
          {unavailable ??
            (next ? (
              <>
                <strong>{when(next.session_date)}</strong> <span>{next.time_slot}</span>
                <div>
                  {next.tutor_name} at {next.location}
                </div>
              </>
            ) : (
              <span>No upcoming lessons</span>
            ))}
        </section>
        <section>
          <h4>Current enrollments</h4>
          {classes.length ? (
            classes.map((e) => (
              <div key={e.id} className={toolbarStyles.enroll}>
                <div>
                  <strong>{e.tutor_name || "Unassigned"}</strong>
                  <span>{e.enrollment_type}</span>
                  <PaymentStatusBadge status={getDisplayPaymentStatus(e)} />
                </div>
                <div>
                  <span>
                    {e.assigned_day} {e.assigned_time}
                  </span>
                  <span>Ends {shortDate(e.end)}</span>
                </div>
              </div>
            ))
          ) : (
            <span>No current enrollment</span>
          )}
        </section>
        <section className={toolbarStyles.facts}>
          <div>
            <span>Last attended</span>
            <strong>{unavailable ?? (last ? when(last.session_date) : "None recorded")}</strong>
          </div>
          {contact && (
            <div>
              <span>Phone</span>
              <strong>{contact}</strong>
            </div>
          )}
        </section>
        {!!upcomingTests.length && (
          <section className={toolbarStyles.tests}>
            <h4>Upcoming tests</h4>
            {upcomingTests.map((test) => (
              <div key={test.id}>
                <time dateTime={test.start_date}>{when(test.start_date)}</time>
                <span>{test.title}</span>
              </div>
            ))}
          </section>
        )}
      </div>
      {/* Footer */}
      <div className="px-4 py-3 border-t border-[#d4a574]/30">
        <Link
          href={`/students/${student.id}`}
          onClick={(e) => {
            e.stopPropagation();
            saveScrollPosition();
          }}
          className="flex items-center justify-center gap-2 w-full px-4 py-2 bg-primary hover:bg-primary-hover text-white rounded-lg text-sm font-medium transition-colors"
        >
          View Full Profile
          <ExternalLink className="h-4 w-4" />
        </Link>
      </div>
    </>
  );
}

const shortDate = (value: string) =>
  new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short" }).format(new Date(value + "T12:00:00"));
const StudentRow = memo(function StudentRow({
  student,
  isSelected,
  saveScrollPosition,
  onClick,
}: {
  student: Student;
  isSelected: boolean;
  saveScrollPosition: () => void;
  onClick: (e: React.MouseEvent<HTMLButtonElement>) => void;
}) {
  const id = student.school_student_id || "#" + student.id;
  const classes = student.overview?.classes ?? [];
  return (
    <div className={toolbarStyles.row} data-preview={isSelected}>
      <Link
        className={toolbarStyles.profile}
        href={"/students/" + student.id}
        onClick={saveScrollPosition}
        prefetch={false}
      >
        <span className={toolbarStyles.identifier}>{id}</span>
        <span className={toolbarStyles.person}>{student.student_name}</span>
        <span className={toolbarStyles.branch}>{student.home_location}</span>
        <span className={toolbarStyles.details}>
          {student.grade && (
            <GradeBadge
              grade={student.grade}
              langStream={student.lang_stream}
              className="text-xs rounded px-1.5 py-0.5 text-gray-800"
            />
          )}
          <span className={toolbarStyles.schoolName}>{student.school}</span>
        </span>
        <span className={toolbarStyles.instructors}>
          {student.overview?.participation !== "Active" ? (
            <State status={student.overview?.participation} />
          ) : classes.length ? (
            <>
              <User size={15} aria-hidden="true" />
              <span>{[...new Set(classes.map((e) => e.tutor_name || "Unassigned"))].join(", ")}</span>
            </>
          ) : (
            <span className="text-ink-subtle">
              {student.overview?.next_start
                ? "Starts " + shortDate(student.overview.next_start)
                : "No current enrollment"}
            </span>
          )}
        </span>
      </Link>
      <button
        className={toolbarStyles.preview}
        aria-haspopup="dialog"
        aria-expanded={isSelected}
        aria-label={"Preview " + student.student_name + " " + id}
        title="Preview"
        onClick={onClick}
      >
        <Eye size={17} />
        <span>Preview</span>
      </button>
    </div>
  );
});

// StudentDetailPopover component (follows SessionDetailPopover pattern)
function StudentDetailPopover({
  student,
  anchor,
  onClose,
  isMobile,
  saveScrollPosition,
}: {
  student: Student;
  anchor: HTMLButtonElement;
  onClose: () => void;
  isMobile: boolean;
  saveScrollPosition: () => void;
}) {
  const asSheet = useAsSheet();
  const { refs, floatingStyles, context } = useFloating<HTMLButtonElement>({
    open: true,
    elements: { reference: anchor },
    onOpenChange: (open) => {
      if (!open) onClose();
    },
    middleware: [
      offset(8),
      flip({ fallbackAxisSideDirection: "end", padding: 16 }),
      shift({ padding: 16 }),
      !asSheet && fitToScreen(16),
    ],
    whileElementsMounted: autoUpdate,
    placement: "bottom-start",
  });

  // On a phone the popover is a sheet along the bottom of the screen.
  const sheet = usePopoverSheet(asSheet, floatingStyles, onClose);

  // A sheet leaves taps outside it to its own backdrop.
  const dismiss = useDismiss(context, { outsidePress: !asSheet });
  const { getFloatingProps } = useInteractions([dismiss]);

  return (
    <FloatingPortal>
      <FloatingFocusManager context={context} modal={asSheet} returnFocus={refs.domReference}>
        <PopoverShell
          sheet={sheet}
          floatingRef={refs.setFloating}
          floatingProps={getFloatingProps({ role: "dialog", "aria-label": student.student_name })}
          inset={false}
          className={cn(
            "bg-paper border-2 border-line-strong shadow-xl",
            sheet.asSheet ? sheet.sheetClass : "w-[360px] max-w-full rounded-lg",
            !sheet.asSheet && !isMobile && "paper-texture",
          )}
          header={<RichPopoverHeader student={student} onClose={sheet.close} />}
        >
          <RichPopoverContent student={student} saveScrollPosition={saveScrollPosition} />
        </PopoverShell>
      </FloatingFocusManager>
    </FloatingPortal>
  );
}

function State({ status }: { status?: ParticipationFilter }) {
  return !status || status === "Active" ? null : (
    <Badge tone={status === "Paused" ? "warning" : "neutral"}>{status}</Badge>
  );
}
function Pick({
  label,
  options,
  values,
  change,
}: {
  label: string;
  options: string[];
  values: string[];
  change: (values: string[]) => void;
}) {
  const [open, toggle] = useState(false),
    [q, query] = useState("");
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const hide = (e: Event) => {
      if (e.target instanceof Node && !ref.current?.contains(e.target)) toggle(false);
    };
    document.addEventListener("pointerdown", hide);
    document.addEventListener("focusin", hide);
    return () => {
      document.removeEventListener("pointerdown", hide);
      document.removeEventListener("focusin", hide);
    };
  }, [open]);
  const shown = options.filter((s) => s.toLowerCase().includes(q.toLowerCase()));
  return (
    <div
      ref={ref}
      className={toolbarStyles.pick}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          toggle(false);
          ref.current?.querySelector("button")?.focus();
        }
      }}
    >
      <Button
        size="sm"
        aria-label={label}
        aria-expanded={open}
        onClick={() => {
          query("");
          toggle(!open);
        }}
      >
        {label}
        <ChevronDown size={13} />
      </Button>
      {open && (
        <div className={toolbarStyles.list}>
          {label === "School" && (
            <Input
              size="sm"
              placeholder="Find a school"
              aria-label="Find a school"
              autoFocus
              value={q}
              onChange={(e) => query(e.target.value)}
            />
          )}
          {!shown.length && <p>No schools found</p>}
          {shown.map((option) => {
            const checked = values.includes(option);
            return (
              <button
                key={option}
                type="button"
                role="checkbox"
                aria-checked={checked}
                className={toolbarStyles.option}
                onClick={() => change(checked ? values.filter((v) => v !== option) : [...values, option])}
              >
                <span aria-hidden="true">{checked && <Check size={16} strokeWidth={3} />}</span>
                {option}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
