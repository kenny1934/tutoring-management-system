"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { LogIn, RefreshCw, ArrowLeft } from "lucide-react";
import { Button, buttonClasses } from "@/components/controls";
import { cn } from "@/lib/utils";
import { CurriculumModalShell } from "@/components/curriculum/CurriculumModalShell";
import { useCurriculumConcepts, useCurriculumSuggestions } from "@/lib/hooks";
import { isCurriculumEligible } from "@/lib/curriculum-labels";
import { useBackToClose } from "@/hooks/useBackToClose";
import { usePlaygroundFrame } from "@/components/lesson/usePlaygroundFrame";
import { PLAYGROUND_ORIGIN, playgroundFrameUrl, readPlaygroundSelection } from "@/lib/playground";
import type { PlaygroundContext, PlaygroundSelection } from "@/lib/playground";
import type { CurriculumSuggestionsResponse, Session } from "@/types";

function SessionTopics({ session, onData }: {
  session: Session;
  onData: (key: string, data: CurriculumSuggestionsResponse | undefined, failed: boolean) => void;
}) {
  const eligible = isCurriculumEligible(session);
  const { data, error } = useCurriculumSuggestions(eligible ? session.student_id : null, session.session_date);
  useEffect(() => { if (eligible) onData(`${session.student_id}:${session.session_date}`, data, !!error); },
    [eligible, session.student_id, session.session_date, data, error, onData]);
  return null;
}

export function PlaygroundPicker({ sessions, onSelect, onClose }: {
  sessions: Session[];
  onSelect: (activities: PlaygroundSelection[]) => void;
  onClose: () => void;
}) {
  const { data: vocabulary, error: vocabError } = useCurriculumConcepts();
  const [reports, setReports] = useState<Record<string, { data?: CurriculumSuggestionsResponse; failed: boolean }>>({});
  const [reload, setReload] = useState(0);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [status, setStatus] = useState<"waiting" | "ready" | "unavailable">("waiting");
  useEffect(() => {
    if (status !== "waiting") return;
    const timer = window.setTimeout(() => setStatus("unavailable"), 10000);
    return () => window.clearTimeout(timer);
  }, [status, reload]);
  const report = useCallback((key: string, data: CurriculumSuggestionsResponse | undefined, failed: boolean) => {
    setReports(prev => prev[key]?.data === data && prev[key]?.failed === failed ? prev : { ...prev, [key]: { data, failed } });
  }, []);
  const uniqueSessions = [...new Map(sessions.map(s => [`${s.student_id}:${s.session_date}`, s])).values()];
  const context = useMemo<PlaygroundContext>(() => {
    const ids = new Set<number>();
    const topics: PlaygroundContext["topics"] = [];
    for (const session of sessions) {
      if (!isCurriculumEligible(session)) continue;
      const data = reports[`${session.student_id}:${session.session_date}`]?.data;
      for (const topic of data?.suggestions || []) {
        if (ids.has(topic.concept_id)) continue;
        ids.add(topic.concept_id);
        topics.push({ name_en: topic.name_en, name_zh: topic.name_zh,
          codes: vocabulary?.find(c => c.id === topic.concept_id)?.codes || [] });
      }
    }
    return { grades: [...new Set(sessions.flatMap(s => s.grade ? [s.grade] : []))], topics,
      incomplete: !!vocabError || !vocabulary || sessions.some(s => isCurriculumEligible(s)
        && (!reports[`${s.student_id}:${s.session_date}`]?.data || reports[`${s.student_id}:${s.session_date}`]?.failed)) };
  }, [sessions, reports, vocabulary, vocabError]);
  const { frame, send } = usePlaygroundFrame(true, context);
  const closePreview = useCallback(() => {
    frame.current?.contentWindow?.postMessage({ type: "csm:close-preview", version: 1 }, PLAYGROUND_ORIGIN);
    setPreviewOpen(false);
  }, [frame]);
  // Preview return never follows a link. Clear its history entry promptly
  // so a delayed cleanup cannot close the next preview the tutor opens.
  useBackToClose(previewOpen, closePreview, { settleMs: 0 });
  useEffect(() => {
    if (!previewOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") { event.preventDefault(); closePreview(); }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [previewOpen, closePreview]);
  useEffect(() => {
    const receive = (event: MessageEvent) => {
      if (event.origin !== PLAYGROUND_ORIGIN || event.source !== frame.current?.contentWindow) return;
      if (event.data?.type === "playground:ready" && event.data.version === 1) setStatus("ready");
      if (event.data?.type === "playground:preview-state" && typeof event.data.open === "boolean") {
        setPreviewOpen(event.data.open); return;
      }
      const activities = readPlaygroundSelection(event.data);
      if (activities) onSelect(activities);
      if (event.data?.type === "playground:close") onClose();
    };
    window.addEventListener("message", receive);
    return () => window.removeEventListener("message", receive);
  }, [frame, onSelect, onClose]);
  return <CurriculumModalShell wide immersive={previewOpen} previewOpen={previewOpen} ariaLabel="Choose Playground activities" closeLabel="Close Playground picker"
    header={<h2 className="font-semibold">Playground</h2>} onClose={onClose}
    headerActions={<div className="flex shrink-0 items-center gap-1">
      <a href={PLAYGROUND_ORIGIN} target="_blank" rel="noopener noreferrer"
        aria-label="Sign in to Playground" title="Open Playground in a new tab"
        className={cn(buttonClasses({ variant: "secondary", size: "sm" }), "gap-1.5 pointer-coarse:min-h-11 pointer-coarse:min-w-11 pointer-coarse:after:hidden")}>
        <LogIn className="h-4 w-4" aria-hidden="true" />
        <span className="hidden sm:inline">Sign in</span>
      </a>
      <Button variant="secondary" size="sm" icon={RefreshCw} aria-label="Reload picker" title="Reload picker" aria-busy={status === "waiting"}
        iconClassName={status === "waiting" ? "animate-spin" : undefined}
        className="pointer-coarse:min-h-11 pointer-coarse:min-w-11 pointer-coarse:after:hidden"
        onClick={() => { setPreviewOpen(false); setStatus("waiting"); setReload(n => n + 1); }}>
        <span className="hidden sm:inline">Reload</span>
      </Button>
    </div>}>
    {uniqueSessions.map(s => <SessionTopics key={`${s.student_id}:${s.session_date}`} session={s} onData={report} />)}
    <div className="relative flex-1 min-h-0 flex flex-col">
    {status === "waiting" && <p role="status" className="absolute inset-0 flex items-center justify-center text-sm text-ink-subtle">Loading activities…</p>}
    {status === "unavailable" && <div role="alert" className="absolute inset-0 flex flex-col items-center justify-center gap-3 p-6 text-center text-sm">
      <p>The activity picker hasn’t responded.</p>
      <p className="text-ink-subtle">Open Playground to sign in or choose an activity, then retry or paste its link into the exercise.</p>
      <Button variant="secondary" icon={ArrowLeft} onClick={onClose} className="pointer-coarse:min-h-11 pointer-coarse:min-w-11 pointer-coarse:after:hidden">Use an activity link</Button>
    </div>}
    <iframe ref={frame} key={reload} onLoad={send} title="Playground activity picker" allow="fullscreen" allowFullScreen
      src={playgroundFrameUrl(`${PLAYGROUND_ORIGIN}/activities/shared/csm-picker.html`, window.location.origin)}
      className={`w-full flex-1 min-h-0 border-0 ${status !== "ready" ? "invisible" : ""}`} />
    </div>
  </CurriculumModalShell>;
}
