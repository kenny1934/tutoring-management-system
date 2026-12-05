"use client";

import { useState, useCallback, useEffect, useRef } from "react";
import { Search, ChevronDown, ChevronRight, ExternalLink, Download, FolderOpen, X, Loader2, XCircle, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { openAnswerFileWithFallback, downloadAnswerFileWithFallback } from "@/lib/answer-file-utils";
import { convertToAliasPath } from "@/lib/file-system";
import { getDisplayName } from "@/lib/exercise-utils";
import { useExerciseAnswerSearch } from "./useExerciseAnswerSearch";
import { ExerciseSourceField } from "./ExerciseSourceField";
import { ExercisePageRangeInput } from "./ExercisePageRangeInput";
import { IconButton, buttonClasses } from "@/components/controls";
import { useToast } from "@/contexts/ToastContext";

interface ExerciseAnswerSectionProps {
  // Identifiers
  clientId: string;
  index: number;
  radioNamePrefix: string;

  // Exercise PDF (for answer search)
  pdfName: string;

  // Exercise page range (to copy into answer on search)
  exercisePageMode: 'simple' | 'custom';
  exercisePageStart: string;
  exercisePageEnd: string;
  exerciseComplexPages: string;

  // Answer field values
  answerPdfName: string;
  answerPageMode: 'simple' | 'custom';
  answerPageStart: string;
  answerPageEnd: string;
  answerComplexPages: string;

  // Callbacks
  onAnswerChange: (field: "answer_pdf_name" | "answer_page_mode" | "answer_page_start" | "answer_page_end" | "answer_complex_pages", value: string) => void;
  onBrowseAnswer?: () => void;
  onFocus?: () => void;

  // Styling
  inputClass?: string;

  // Feature flags
  canBrowseFiles: boolean;
  autoSearch?: boolean;
  readOnly?: boolean;
  onAnswerFound?: (source: string, answerPath: string) => void;
}

type ActionState = 'idle' | 'loading' | 'error';

/** Shared button for answer open/download actions with loading/error states */
function AnswerActionButton({ state, message, onClick, Icon, title, size, busy }: {
  state: ActionState;
  message: string | undefined;
  onClick: () => void;
  Icon: LucideIcon;
  title: string;
  size: 'sm' | 'md';
  busy: boolean;
}) {
  const iconClass = "h-3.5 w-3.5";
  const msgMaxW = size === 'sm' ? "max-w-[120px]" : "max-w-[140px]";
  const isLoading = state === 'loading';
  const showMessage = isLoading && message;

  return (
    <button
      type="button"
      onClick={onClick}
      disabled={busy}
      aria-label={title}
      className={cn(
        buttonClasses({ variant: "secondary", size: "sm" }),
        "min-w-[44px] min-h-[44px] md:min-w-0 md:min-h-0 shrink-0",
        !showMessage && "w-7 px-0"
      )}
      title={showMessage ? message : title}
    >
      {isLoading ? <Loader2 className={cn(iconClass, "text-ink-subtle animate-spin")} />
        : state === 'error' ? <XCircle className={cn(iconClass, "text-red-600")} />
        : <Icon className={cn(iconClass, "text-ink-subtle")} />}
      {showMessage && (
        <span className={cn(
          "text-[11px] text-amber-700 dark:text-amber-400 italic whitespace-nowrap truncate",
          msgMaxW,
          size === 'sm' && "hidden md:inline"
        )}>{message}</span>
      )}
    </button>
  );
}

export function ExerciseAnswerSection({
  clientId,
  index,
  radioNamePrefix,
  pdfName,
  exercisePageMode,
  exercisePageStart,
  exercisePageEnd,
  exerciseComplexPages,
  answerPdfName,
  answerPageMode,
  answerPageStart,
  answerPageEnd,
  answerComplexPages,
  onAnswerChange,
  onBrowseAnswer,
  onFocus,
  inputClass = "",
  canBrowseFiles,
  autoSearch = false,
  readOnly = false,
  onAnswerFound,
}: ExerciseAnswerSectionProps) {
  const [expanded, setExpanded] = useState(false);
  const [openState, setOpenState] = useState<ActionState>('idle');
  const [downloadState, setDownloadState] = useState<ActionState>('idle');
  const [actionMessage, setActionMessage] = useState<string | undefined>();
  const busyRef = useRef(false);
  const automaticAnswer = useRef<{ source: string; path: string; pages: string[] | null } | null>(null);
  const { showToast } = useToast();

  useEffect(() => {
    const previous = automaticAnswer.current;
    if (!previous || readOnly) return;
    if (answerPdfName && answerPdfName !== previous.path) { automaticAnswer.current = null; return; }
    if (previous.source === pdfName) return;
    automaticAnswer.current = null;
    if (answerPdfName !== previous.path) return;
    onAnswerChange('answer_pdf_name', '');
    const pages = [answerPageMode, answerPageStart, answerPageEnd, answerComplexPages];
    if (previous.pages?.every((value, index) => value === pages[index])) {
      onAnswerChange('answer_page_mode', 'simple');
      onAnswerChange('answer_page_start', '');
      onAnswerChange('answer_page_end', '');
      onAnswerChange('answer_complex_pages', '');
    }
  }, [pdfName, answerPdfName, answerPageMode, answerPageStart, answerPageEnd, answerComplexPages, onAnswerChange, readOnly]);

  // Shared helper for open/download actions
  const runAction = useCallback(async (
    action: (path: string, onProgress?: (msg: string) => void) => Promise<boolean>,
    setState: React.Dispatch<React.SetStateAction<ActionState>>,
    errorMsg: string
  ) => {
    if (!answerPdfName || busyRef.current) return;
    busyRef.current = true;
    setState('loading');
    try {
      const success = await action(answerPdfName, (msg) => setActionMessage(msg));
      if (success) {
        setState('idle');
      } else {
        setState('error');
        showToast(errorMsg, 'error');
        setTimeout(() => setState(prev => prev === 'error' ? 'idle' : prev), 2000);
      }
    } finally {
      setActionMessage(undefined);
      busyRef.current = false;
    }
  }, [answerPdfName, showToast]);

  const handleOpen = useCallback(() => {
    runAction(openAnswerFileWithFallback, setOpenState, 'Failed to open answer file');
  }, [runAction]);

  const handleDownload = useCallback(() => {
    runAction(downloadAnswerFileWithFallback, setDownloadState, 'Failed to download answer file');
  }, [runAction]);

  // Toggle expanded state
  const toggleExpanded = useCallback(() => {
    setExpanded(prev => !prev);
  }, []);

  const { searchState, search, suppressAuto } = useExerciseAnswerSearch({
    source: pdfName, answerPath: answerPdfName, autoSearch, readOnly,
    onFound: (answer, manual) => {
      automaticAnswer.current = manual ? null : {
        source: pdfName, path: answer.path,
        pages: answerPageMode === 'custom' || answerPageStart || answerPageEnd || answerComplexPages
          ? null : [exercisePageMode, exercisePageStart, exercisePageEnd, exerciseComplexPages],
      };
      if (onAnswerFound) onAnswerFound(pdfName, answer.path);
      else {
        onAnswerChange('answer_pdf_name', answer.path);
        if (!answerPageStart && !answerPageEnd && !answerComplexPages) {
          onAnswerChange('answer_page_mode', exercisePageMode);
          onAnswerChange('answer_page_start', exercisePageStart);
          onAnswerChange('answer_page_end', exercisePageEnd);
          onAnswerChange('answer_complex_pages', exerciseComplexPages);
        }
      }
      if (manual) setExpanded(true);
    },
  });

  // Auto-translate pasted drive letter paths (e.g., V:\... → [Courseware Developer 中學]\...)
  const handleAnswerPaste = useCallback(async (e: React.ClipboardEvent<HTMLInputElement>) => {
    automaticAnswer.current = null;
    suppressAuto();
    const pastedText = e.clipboardData.getData('text');
    const driveMatch = pastedText.match(/^["']?([A-Za-z]):[\\\/]/);
    if (!driveMatch) return; // Let default paste happen

    e.preventDefault();
    const cleanPath = pastedText.replace(/^["']|["']$/g, '').replace(/\//g, '\\');
    const convertedPath = await convertToAliasPath(cleanPath);
    onAnswerChange('answer_pdf_name', convertedPath);
  }, [onAnswerChange, suppressAuto]);

  // Clear answer
  const handleClear = useCallback(() => {
    automaticAnswer.current = null;
    suppressAuto();
    onAnswerChange('answer_pdf_name', '');
    onAnswerChange('answer_page_mode', 'simple');
    onAnswerChange('answer_page_start', '');
    onAnswerChange('answer_page_end', '');
    onAnswerChange('answer_complex_pages', '');
  }, [onAnswerChange, suppressAuto]);

  const isBusy = openState === 'loading' || downloadState === 'loading';

  return (
    <div className="mt-1 pt-1 border-t border-line">
      {/* Header row with toggle and action buttons */}
      <div className="flex items-center gap-2">
        <IconButton
          label={expanded ? "Hide the answer" : "Show the answer"}
          icon={expanded ? ChevronDown : ChevronRight}
          size="sm"
          onClick={toggleExpanded}
          aria-expanded={expanded}
        />
        <span className="text-xs text-ink-subtle">Answers</span>

        {answerPdfName ? (
          <>
            {/* Answer is set - show filename + Open + Download */}
            <span className="text-xs text-green-700 dark:text-green-400 truncate flex-1 min-w-0" title={answerPdfName}>
              {getDisplayName(answerPdfName)}
            </span>
            {!expanded && (
              <>
                <AnswerActionButton state={openState} message={actionMessage} onClick={handleOpen} Icon={ExternalLink} title="Open answer file" size="sm" busy={isBusy} />
                <AnswerActionButton state={downloadState} message={actionMessage} onClick={handleDownload} Icon={Download} title="Download answer file" size="sm" busy={isBusy} />
              </>
            )}
          </>
        ) : (
          <>
            {/* Answer not set - show "Not set" + Search */}
            <span className="text-xs text-ink-subtle" role="status">{readOnly ? "Not attached" : searchState === "searching" ? "Finding answer…" : searchState === "not_found" ? "Not found" : searchState === "error" ? "Search unavailable" : "Add"}</span>
            <button
              type="button"
              onClick={() => { void search(); }}
              disabled={readOnly || searchState === 'searching' || !pdfName}
              className={cn(
                buttonClasses({ variant: "secondary", size: "sm" }),
                "min-w-[44px] min-h-[44px] md:min-w-0 md:min-h-0 w-7 px-0 shrink-0"
              )}
              title={!pdfName ? "Set PDF first" : searchState === 'not_found' ? "No answer found. Search again" : searchState === 'error' ? "Search unavailable. Retry" : "Search for answer file"}
              aria-label={!pdfName ? "Set PDF first" : searchState === 'not_found' ? "No answer found. Search again" : searchState === 'error' ? "Search unavailable. Retry" : "Search for answer file"}
            >
              {searchState === 'searching' ? (
                <Loader2 className="h-3.5 w-3.5 text-amber-700 animate-spin" />
              ) : (
                <Search className="h-3.5 w-3.5 text-ink-subtle" />
              )}
            </button>
          </>
        )}
      </div>

      {/* Expanded content */}
      {expanded && (
        <div className="pl-5 space-y-1 mt-1">
          {/* Answer path input + buttons */}
          <div className="flex flex-wrap items-start gap-2">
            <ExerciseSourceField
              label="Answer PDF path"
              type="text"
              value={answerPdfName}
              onChange={(e) => { automaticAnswer.current = null; suppressAuto(); onAnswerChange('answer_pdf_name', e.target.value); }}
              readOnly={readOnly}
              onPaste={handleAnswerPaste}
              onFocus={onFocus}
              placeholder="Answer PDF path"
              className={cn(inputClass, "h-8 px-2 text-sm")}
            />
            {/* Browse for answer file - right next to path */}
            {!readOnly && canBrowseFiles && onBrowseAnswer && (
              <button
                type="button"
                onClick={() => { automaticAnswer.current = null; suppressAuto(); onBrowseAnswer?.(); }}
                className={cn(
                  buttonClasses({ variant: "secondary", size: "sm" }),
                  "min-w-[44px] min-h-[44px] md:min-w-0 md:min-h-0 w-7 px-0 shrink-0"
                )}
                title="Browse for answer file"
                aria-label="Browse for answer file"
              >
                <FolderOpen className="h-3.5 w-3.5 text-ink-subtle" />
              </button>
            )}
            {answerPdfName && (
              <>
                <AnswerActionButton state={openState} message={actionMessage} onClick={handleOpen} Icon={ExternalLink} title="Open answer file" size="md" busy={isBusy} />
                <AnswerActionButton state={downloadState} message={actionMessage} onClick={handleDownload} Icon={Download} title="Download answer file" size="md" busy={isBusy} />
              </>
            )}
            {/* Clear answer */}
            {!readOnly && answerPdfName && (
              <IconButton
                label="Clear answer"
                icon={X}
                size="sm"
                tone="danger"
                onClick={handleClear}
                className="min-w-[44px] min-h-[44px] md:min-w-0 md:min-h-0 ml-auto"
              />
            )}
          </div>

          {/* Answer page range */}
          <ExercisePageRangeInput
            radioName={`${radioNamePrefix}-answer-page-mode-${index}`}
            pageMode={answerPageMode}
            pageStart={answerPageStart}
            pageEnd={answerPageEnd}
            complexPages={answerComplexPages}
            onPageModeChange={(mode) => onAnswerChange('answer_page_mode', mode)}
            onPageStartChange={(value) => onAnswerChange('answer_page_start', value)}
            onPageEndChange={(value) => onAnswerChange('answer_page_end', value)}
            onComplexPagesChange={(value) => onAnswerChange('answer_complex_pages', value)}
            onFocus={onFocus}
            inputClass={inputClass}
          />
        </div>
      )}
    </div>
  );
}
