import { useMemo } from "react";
import { usePathname } from "next/navigation";
import { BookOpen, Calendar, CheckCircle, Clock, Filter, Grid3x3, RefreshCw, Sparkles, User, Zap } from "lucide-react";
import { formatTimeAgo } from "@/lib/formatters";
import { useRecordHistory } from "./RecordHistory";
import { QUICK_ACTIONS, type ResultItem, type NestedCommand, type PageItem } from "./types";
import type { SearchRecord } from "./SearchRecordDetail";
import type { SearchFilters } from "./search-filters";

type HomeOptions = {
  searches: string[];
  actions: ResultItem[];
  commands: NestedCommand[];
  pages: PageItem[];
  openRecord: (type: SearchRecord["type"], id: number) => void;
  browse: (filter: Partial<SearchFilters>) => void;
  courseware: () => void;
  submenu: (id: string) => void;
};

const icons = { student: User, session: Calendar, enrollment: BookOpen };
const paths = { student: "students", session: "sessions", enrollment: "enrollments" };
const pageItem = (page: PageItem): ResultItem => ({ ...page, type: "page" });

// Keyboard navigation and the rendered sections share this ordering.
export function useSearchHome({ searches, actions, commands, pages, openRecord, browse, courseware, submenu }: HomeOptions) {
  const path = usePathname();
  const { visits, page, clear } = useRecordHistory();
  const groups = useMemo(() => {
    const current = page && path === `/${paths[page.type]}/${page.id}` ? page : undefined;
    const suggestions: ResultItem[] = [];
    const suggest = (id: string, title: string, icon: ResultItem["icon"], execute: () => void) =>
      suggestions.push({ id: "suggest-" + id, title, icon, execute, type: "action" });
    const promoted = new Set<string>();
    if (current?.studentId && current.studentName) {
      const student = { id: current.studentId, name: current.studentName };
      if (current.type !== "student") suggest("student", "View student", User, () => openRecord("student", student.id));
      suggest("sessions", "Student sessions", Calendar, () => browse({ category: "sessions", student }));
      if (current.type !== "enrollment") suggest("enrolments", "Student enrolments", BookOpen, () => browse({ category: "enrollments", student }));
      if (current.type === "student") {
        suggest("makeups", "Pending make-ups", RefreshCw, () => browse({ category: "sessions", status: "pending-makeups", student }));
        promoted.add("action-makeups");
      }
    } else if (path === "/" || path === "/sessions") {
      suggest("today", "Today’s sessions", Calendar, () => browse({ category: "sessions", dates: "today" }));
      suggest("makeups", "Pending make-ups", RefreshCw, () => browse({ category: "sessions", status: "pending-makeups" }));
      promoted.add("action-today");
      promoted.add("action-makeups");
      if (path === "/sessions") suggest("attendance", "Awaiting attendance", CheckCircle, () => browse({ category: "sessions", status: "unmarked" }));
    } else if (path === "/courseware" || path.startsWith("/courseware/")) {
      suggest("courseware", "Search courseware", BookOpen, courseware);
    }
    const recent: ResultItem[] = visits.filter(v => v.type !== current?.type || v.id !== current.id).map(v => ({
      id: `${v.type}-${v.id}`, type: v.type, title: v.title, subtitle: `${v.subtitle} · ${formatTimeAgo(new Date(v.at).toISOString())}`,
      icon: icons[v.type], execute: () => openRecord(v.type, v.id),
    }));
    const terms: ResultItem[] = searches.map(title => ({ id: "recent-" + encodeURIComponent(title), type: "recent", title, icon: Clock }));
    const nested: ResultItem[] = commands.map(cmd => ({
      id: cmd.id, type: "action", title: cmd.title, subtitle: `${cmd.children?.length || 0} options →`,
      icon: cmd.icon, execute: () => submenu(cmd.id),
    }));
    return [
      { title: "Suggested", icon: Zap, items: suggestions },
      { title: "Recently visited", history: "visits", icon: Clock, items: recent },
      { title: "Recent searches", history: "terms", icon: Clock, items: terms },
      { title: "Actions", icon: Sparkles, items: actions },
      { title: "Commands", icon: Filter, items: nested },
      { title: "Quick actions", icon: Zap, items: QUICK_ACTIONS.filter(a => !promoted.has(a.id)).map(pageItem) },
      { title: "Pages", icon: Grid3x3, items: pages.map(pageItem) },
    ].filter(group => group.items.length);
  }, [visits, page, path, searches, actions, commands, pages, openRecord, browse, courseware, submenu]);
  return { groups, clear };
}
