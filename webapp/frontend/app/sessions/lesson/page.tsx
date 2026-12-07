"use client";

import { sameTimeSlot } from "@/lib/time-slots";
import { useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import dynamic from "next/dynamic";
import { useSessions, usePageTitle, useUnlistedLessons } from "@/lib/hooks";
import { useAuth } from "@/contexts/AuthContext";
import { PageSurface } from "@/components/layout/PageSurface";
import { ArrowLeft, Users, UserPlus } from "lucide-react";
import { useLocation } from "@/contexts/LocationContext";
import { Button } from "@/components/controls";
import type { UnlistedLesson } from "@/types";
import { LessonRosterSwitchSkeleton } from "@/components/lesson/LessonRosterSwitchSkeleton";
import { LessonUnavailable } from "@/components/lesson/LessonUnavailable";

const NO_UNLISTED_LESSONS: UnlistedLesson[] = [];

const TaughtLessonModal = dynamic(
  () => import("@/components/sessions/TaughtLessonModal").then(mod => ({ default: mod.TaughtLessonModal })),
  { ssr: false }
);

const LessonWideMode = dynamic(
  () => import("@/components/lesson/LessonWideMode").then(mod => ({ default: mod.LessonWideMode })),
  { ssr: false }
);

export default function LessonWidePage() {
  const searchParams = useSearchParams();
  const date = searchParams.get("date");
  const slot = searchParams.get("slot");
  const tutorId = searchParams.get("tutor_id");
  const { isReadOnly } = useAuth();
  const { selectedLocation } = useLocation();
  const [addingUnlisted, setAddingUnlisted] = useState(false);

  usePageTitle(slot ? `Lesson ${slot}` : "Lesson Mode");

  // Fetch all sessions for this tutor + date
  const { data: allSessions, isLoading, error: sessionsError, mutate } = useSessions({
    date: date || undefined,
    tutor_id: tutorId ? parseInt(tutorId, 10) : undefined,
    limit: 50,
  });

  // Students taught in this slot whose lessons aren't in CSM yet
  const { data: waitingThatDay = NO_UNLISTED_LESSONS, isLoading: waitingLoading, error: waitingError, mutate: mutateWaiting } = useUnlistedLessons(
    date && tutorId ? { status: "waiting", tutor_id: parseInt(tutorId, 10), from_date: date, to_date: date } : null
  );
  const unlistedLessons = useMemo(
    () => waitingThatDay.filter((lesson) => sameTimeSlot(lesson.time_slot, slot)),
    [waitingThatDay, slot],
  );

  // Every lesson in the slot, whatever its status. The slot's own Draft is
  // kept with one of them, so a student marked absent part way through the
  // lesson never moves it.
  const slotSessionIds = useMemo(
    () => (allSessions && slot ? allSessions.filter((s) => sameTimeSlot(s.time_slot, slot)).map((s) => s.id) : []),
    [allSessions, slot],
  );

  // Filter to only sessions in the specified time slot
  const sessions = useMemo(() => {
    if (!allSessions || !slot) return [];
    return allSessions.filter(
      (s) => sameTimeSlot(s.time_slot, slot)
        && s.session_status !== "Cancelled"
        && !s.session_status.includes("Pending Make-up")
        && !s.session_status.includes("Make-up Booked")
    );
  }, [allSessions, slot]);

  const returnParams = new URLSearchParams();
  if (date) returnParams.set("date", date);
  if (tutorId) returnParams.set("tutor", tutorId);
  const returnHref = `/sessions${returnParams.size ? `?${returnParams}` : ""}`;

  // Validation
  if (!date || !slot || !tutorId) {
    return (
      <PageSurface fullHeight>
        <LessonUnavailable slot={slot} returnHref={returnHref}
          message="Missing required parameters. Open lesson mode from the sessions page." />
      </PageSurface>
    );
  }

  if (isLoading || waitingLoading) {
    return (
      <PageSurface fullHeight>
        <div className="flex-1 flex flex-col gap-2 p-2 overflow-hidden">
          {/* Header */}
          <div className="relative rounded-2xl bg-gradient-to-br from-[#b89968] via-[#a67c52] to-[#8b6f47] p-1 flex-shrink-0">
            <div className="flex items-center gap-3 px-3 py-2.5 bg-[#2d4739] dark:bg-[#1a2821] shadow-inner rounded-[12px]" style={{ textShadow: '1px 1px 3px rgba(0,0,0,0.4)' }}>
              <div className="p-1.5 rounded-lg">
                <ArrowLeft className="h-4 w-4 text-white/40" />
              </div>
              <div className="flex items-center gap-2">
                <Users className="h-4 w-4 text-white/40" />
                <span className="text-sm font-bold text-white/60">{slot}</span>
                <span role="status" className="text-xs text-white/60">Loading...</span>
              </div>
            </div>
          </div>
          {/* Body skeleton: sidebar + viewer */}
          <div className="flex-1 flex gap-2 min-h-0">
            {/* Sidebar skeleton */}
            <div className="hidden md:flex flex-col gap-2 w-64 flex-shrink-0">
              <LessonRosterSwitchSkeleton />
              <div className="h-6 shimmer-sepia rounded-lg w-20" />
              {[1, 2, 3, 4].map((i) => (
                <div key={i} className="h-10 shimmer-sepia rounded-lg" />
              ))}
              <div className="h-6 shimmer-sepia rounded-lg w-20 mt-2" />
              {[5, 6].map((i) => (
                <div key={i} className="h-10 shimmer-sepia rounded-lg" />
              ))}
            </div>
            {/* Viewer skeleton */}
            <div className="flex-1 shimmer-sepia rounded-xl" />
          </div>
        </div>
      </PageSurface>
    );
  }

  if (sessions.length === 0 && unlistedLessons.length === 0) {
    const unavailable = Boolean(sessionsError || waitingError);
    return (
      <PageSurface fullHeight>
        <LessonUnavailable slot={slot} returnHref={returnHref}
          message={unavailable ? "Unable to load this lesson. Return to sessions and try again." : "No sessions found for this time slot."}>
          {!unavailable && !isReadOnly && (
            <Button size="sm" variant="secondary" icon={UserPlus} onClick={() => setAddingUnlisted(true)}>
              Add a student who isn&apos;t listed
            </Button>
          )}
        </LessonUnavailable>
        {addingUnlisted && (
          <TaughtLessonModal
            isOpen
            onClose={() => setAddingUnlisted(false)}
            prefill={{
              date,
              timeSlot: slot,
              location: selectedLocation === "All Locations" ? null : selectedLocation,
              tutorId: parseInt(tutorId, 10),
            }}
            onSaved={() => { mutate(); mutateWaiting(); }}
          />
        )}
      </PageSurface>
    );
  }

  return (
    <PageSurface fullHeight>
      <LessonWideMode
        sessions={sessions}
        initialSessionId={Number(searchParams.get("lesson_session")) || undefined}
        slotSessionIds={slotSessionIds}
        date={date}
        slot={slot}
        tutorId={parseInt(tutorId, 10)}
        onSessionDataChange={() => { mutate(); mutateWaiting(); }}
        isReadOnly={isReadOnly}
        unlistedLessons={unlistedLessons}
      />
    </PageSurface>
  );
}
