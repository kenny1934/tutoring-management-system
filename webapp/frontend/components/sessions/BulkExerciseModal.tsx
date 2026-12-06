"use client";

import React, { useState, useEffect, useRef, useCallback, useMemo } from "react";
import { useFormDirtyTracking, useDeleteConfirmation, useFileActions } from "@/lib/ui-hooks";
import { createPortal } from "react-dom";
import { Modal } from "@/components/ui/modal";
import { Button, IconButton } from "@/components/controls";
import { Plus, PenTool, Home, Printer, Loader2, XCircle, Download, Check, GripVertical, Clipboard, Globe, ExternalLink } from "lucide-react";
import { Reorder, useDragControls } from "framer-motion";
import type { DragControls } from "framer-motion";
import { cn } from "@/lib/utils";
import { sessionsAPI, api } from "@/lib/api";
import { updateSessionInCache } from "@/lib/session-cache";
import { useToast } from "@/contexts/ToastContext";
import type { Session, PageSelection } from "@/types";
import { isFileSystemAccessSupported, convertToAliasPath } from "@/lib/file-system";
import { FolderTreeModal, type FileSelection } from "@/components/ui/folder-tree-modal";
import { PaperlessSearchModal } from "@/components/ui/paperless-search-modal";
import { FileSearchModal } from "@/components/ui/file-search-modal";
import { combineExerciseRemarks, validateExercisePageRange, parsePageInput, getPageFieldsFromSelection, insertExercisesAfterIndex, type ExerciseValidationError, type ExerciseFormItemBase, generateClientId, createExercise, createExerciseFromSelection, getExerciseClipboard, copyExercisesToClipboard, createExercisesFromClipboard, CLIPBOARD_EVENT, type ExerciseClipboardData, isUrl, hasExerciseSource, extractUrlFromPaste } from "@/lib/exercise-utils";
import { ExerciseSelectionBar } from "./ExerciseSelectionBar";
import { fillExerciseAnswer } from "./exercise-answer-fill";
import styles from "./ExerciseModal.module.css";
import { ExerciseSourceField } from "./ExerciseSourceField";
import { ExercisePageRangeInput } from "./ExercisePageRangeInput";
import { ExerciseActionButtons } from "./ExerciseActionButtons";
import { ResourceBrowseDropdown } from "./ResourceBrowseDropdown";
import { PlaygroundPicker } from "./PlaygroundPicker";
import type { PlaygroundSelection } from "@/lib/playground";
import { YouTubeThumbnail } from "@/components/ui/url-badge";
import { ExerciseDeleteButton } from "./ExerciseDeleteButton";
import { ExerciseAnswerSection } from "./ExerciseAnswerSection";
import { SummerBulkAssignSection } from "./SummerMaterialsSection";
import { ExerciseModal } from "./ExerciseModal";
import { TrendingCoursewareSection } from "./TrendingCoursewareSection";
import { CurriculumSuggestionSection } from "./CurriculumSuggestionSection";
import { bulkDownloadByStudent, bulkPrintAllStudents, groupExercisesByStudent } from "@/lib/bulk-exercise-download";
import { printErrorMessage } from "@/lib/lesson-utils";
import { exerciseInputClass } from "./exercise-constants";
import { GradeBadge } from "@/components/ui/grade-label";
import { ExerciseTutorWarning } from "./ExerciseTutorWarning";
import { useAuth } from "@/contexts/AuthContext";

// Re-export type for external consumers
export type ExerciseFormItem = ExerciseFormItemBase;

/** Thin wrapper for Reorder.Item that provides drag controls via render prop */
function ReorderableItem({ value, children }: {
  value: string;
  children: (controls: DragControls) => React.ReactNode;
}) {
  const controls = useDragControls();
  return (
    <Reorder.Item
      value={value}
      dragListener={false}
      dragControls={controls}
      style={{ listStyle: "none" }}
    >
      {children(controls)}
    </Reorder.Item>
  );
}

interface BulkExerciseModalProps {
  sessions: Session[];
  exerciseType: "CW" | "HW";
  isOpen: boolean;
  onClose: () => void;
  onSave?: (sessionIds: number[], exercises: ExerciseFormItem[]) => void;
}

/**
 * Every "assign to the selected sessions" button and the C/H shortcuts open
 * this. When only one session is selected there is nothing bulk about the
 * job, so the ordinary exercise modal opens instead. That one has the Trending
 * and School Progress strips, the recap and the duplicate warnings, and it
 * shows the exercises the session already has, where the bulk modal can only
 * add more on top.
 */
export function BulkExerciseModal(props: BulkExerciseModalProps) {
  const { sessions, exerciseType, isOpen, onClose, onSave } = props;
  if (sessions.length === 1) {
    return (
      <ExerciseModal
        session={sessions[0]}
        exerciseType={exerciseType}
        isOpen={isOpen}
        onClose={onClose}
        onSave={onSave && ((sessionId, saved) => onSave([sessionId], saved))}
      />
    );
  }
  return <GroupExerciseModal {...props} />;
}

function GroupExerciseModal({
  sessions,
  exerciseType,
  isOpen,
  onClose,
  onSave,
}: BulkExerciseModalProps) {
  const { isReadOnly } = useAuth();
  const [isSaving, setIsSaving] = useState(false);
  const [exercises, setExercises] = useState<ExerciseFormItem[]>([]);
  const [selectedIndices, setSelectedIndices] = useState<Set<number>>(new Set());
  const [showBulkDeleteConfirm, setShowBulkDeleteConfirm] = useState(false);
  const [focusedRowIndex, setFocusedRowIndex] = useState<number | null>(null);
  const [playgroundTarget, setPlaygroundTarget] = useState<string | null>(null);
  useEffect(() => { if (!isOpen) setPlaygroundTarget(null); }, [isOpen]);

  const addPlaygroundActivities = (activities: PlaygroundSelection[]) => {
    if (isReadOnly || isSaving) return;
    setExercises(prev => {
      const index = prev.findIndex(ex => ex.clientId === playgroundTarget);
      if (index < 0) return prev;
      const additions = activities.map(activity => ({ ...createExercise(exerciseType), url: activity.url, url_title: activity.title }));
      const next = [...prev];
      if (!hasExerciseSource(next[index])) {
        additions[0] = { ...additions[0], clientId: next[index].clientId, remarks: next[index].remarks };
        next.splice(index, 1, ...additions);
      }
      else next.splice(index + 1, 0, ...additions);
      return next;
    });
    setSelectedIndices(new Set());
    setFocusedRowIndex(null);
    setIsDirty(true);
    setPlaygroundTarget(null);
  };

  const [canBrowseFiles, setCanBrowseFiles] = useState(false);
  const [folderPickerOpen, setFolderPickerOpen] = useState(false);
  const [browsingForIndex, setBrowsingForIndex] = useState<number | null>(null);
  const [paperlessSearchOpen, setPaperlessSearchOpen] = useState(false);
  const [searchingForIndex, setSearchingForIndex] = useState<number | null>(null);
  const [isDraggingOver, setIsDraggingOver] = useState<number | null>(null);
  const [fileSearchOpen, setFileSearchOpen] = useState(false);
  const [searchFilename, setSearchFilename] = useState("");
  const [searchForIndex, setSearchForIndex] = useState<number | null>(null);
  const [batchSearchOpen, setBatchSearchOpen] = useState(false);
  const [searchFilenames, setSearchFilenames] = useState<string[]>([]);
  const bulkOutputRunning = useRef(false);
  const [printAllState, setPrintAllState] = useState<'idle' | 'loading'>('idle');
  const [downloadAllState, setDownloadAllState] = useState<'idle' | 'loading'>('idle');
  const [showSaveConfirm, setShowSaveConfirm] = useState(false);
  const [saveProgress, setSaveProgress] = useState<{ current: number; total: number } | null>(null);
  // Per-session save status for visual feedback
  const [sessionSaveStatus, setSessionSaveStatus] = useState<Record<number, 'saving' | 'success' | 'error'>>({});
  const [validationErrors, setValidationErrors] = useState<ExerciseValidationError[]>([]);
  // Clipboard paste state
  const [clipboardData, setClipboardData] = useState<ExerciseClipboardData | null>(null);
  const [showPasteConfirm, setShowPasteConfirm] = useState(false);
  // Answer file browse state
  const [answerFolderTreeOpen, setAnswerFolderTreeOpen] = useState(false);
  const [browsingForAnswerClientId, setBrowsingForAnswerClientId] = useState<string | null>(null);
  const { showToast } = useToast();

  // Wrapper for onClose that includes state reset
  const closeAndReset = useCallback(() => {
    setExercises([]);
    setValidationErrors([]);
    setSelectedIndices(new Set());
    setShowBulkDeleteConfirm(false);
    onClose();
  }, [onClose]);

  // Form dirty tracking hook
  const {
    isDirty, setIsDirty, showCloseConfirm, setShowCloseConfirm,
    handleCloseAttempt, confirmDiscard, cancelClose,
  } = useFormDirtyTracking(isOpen, closeAndReset);

  // Delete exercise handler for confirmation hook
  const handleDeleteExercise = useCallback((index: number) => {
    setExercises((prev) => prev.filter((_, i) => i !== index));
    setIsDirty(true);
    setFocusedRowIndex(null);
    setSelectedIndices(new Set());
  }, [setIsDirty]);

  // Delete confirmation hook
  const {
    pendingIndex: pendingDeleteIndex, requestDelete, confirmDelete, cancelDelete, isPending: isDeletePending,
  } = useDeleteConfirmation(handleDeleteExercise);

  // File open/print actions (from ui-hooks) - no stamp info for bulk modal
  const { fileActionState, handleOpenFile, handlePrintFile } = useFileActions();

  // Check for File System Access API support on mount
  useEffect(() => {
    setCanBrowseFiles(isFileSystemAccessSupported());
  }, []);

  // Ref for focusing newly added exercise input
  const newExerciseInputRef = useRef<HTMLInputElement>(null);
  const shouldFocusNewRef = useRef(false);

  // Clipboard sync — update clipboard state when modal is open
  useEffect(() => {
    if (!isOpen) return;
    setClipboardData(getExerciseClipboard());
    const handler = () => setClipboardData(getExerciseClipboard());
    window.addEventListener(CLIPBOARD_EVENT, handler);
    return () => window.removeEventListener(CLIPBOARD_EVENT, handler);
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) { setSelectedIndices(new Set()); setShowBulkDeleteConfirm(false); }
  }, [isOpen]);

  const handlePasteRequest = useCallback(() => {
    const clipboard = getExerciseClipboard();
    if (!clipboard) return;
    setClipboardData(clipboard);
    setShowPasteConfirm(true);
  }, []);

  const handlePasteConfirm = useCallback(() => {
    if (!clipboardData) return;
    const newExercises = createExercisesFromClipboard(clipboardData.exercises, exerciseType);
    setExercises(prev => [...prev, ...newExercises]);
    setIsDirty(true);
    shouldFocusNewRef.current = true;
    setShowPasteConfirm(false);
    setSelectedIndices(new Set());
    showToast(
      `Pasted ${newExercises.length} exercise${newExercises.length !== 1 ? 's' : ''}${clipboardData.sourceStudentName ? ` from ${clipboardData.sourceStudentName}` : ''}`,
      'success'
    );
  }, [clipboardData, exerciseType, showToast, setIsDirty]);

  const toggleSelectAll = useCallback(() => {
    setSelectedIndices(previous => previous.size === exercises.length ? new Set() : new Set(exercises.map((_, index) => index)));
  }, [exercises]);
  const handleCopyExercises = useCallback(() => {
    const chosen = selectedIndices.size ? exercises.filter((_, index) => selectedIndices.has(index)) : exercises;
    copyExercisesToClipboard(chosen, sessions[0]?.id ?? 0, `${sessions.length} selected sessions`);
    setClipboardData(getExerciseClipboard());
  }, [exercises, selectedIndices, sessions]);
  const handleBulkDeleteRequest = useCallback(() => {
    if (isReadOnly || isSaving || !selectedIndices.size) return;
    cancelDelete();
    setShowPasteConfirm(false);
    setShowBulkDeleteConfirm(true);
  }, [isReadOnly, isSaving, selectedIndices.size, cancelDelete]);
  const handleBulkDeleteConfirm = useCallback(() => {
    if (isReadOnly || isSaving) return;
    setExercises(previous => previous.filter((_, index) => !selectedIndices.has(index)));
    setSelectedIndices(new Set());
    setShowBulkDeleteConfirm(false);
    setFocusedRowIndex(null);
    setIsDirty(true);
  }, [isReadOnly, isSaving, selectedIndices, setIsDirty]);

  // Initiate save - shows confirmation first
  const initiateSave = useCallback(() => {
    if (isReadOnly) return;
    // Filter out exercises with empty PDF names
    const validExercises = exercises.filter(hasExerciseSource);
    const emptyCount = exercises.length - validExercises.length;

    if (emptyCount > 0) {
      showToast(`Removed ${emptyCount} empty exercise(s)`, 'info');
      setExercises(validExercises);
    }

    if (validExercises.length === 0) {
      showToast('No valid exercises to save', 'error');
      return;
    }

    // Validate page ranges before showing confirmation
    const errors: ExerciseValidationError[] = [];
    validExercises.forEach((ex, idx) => {
      errors.push(...validateExercisePageRange(ex, idx));
    });

    if (errors.length > 0) {
      setValidationErrors(errors);
      const firstError = errors[0];
      showToast(`Row ${firstError.index + 1}: ${firstError.message}`, 'error');
      return;
    }

    setValidationErrors([]);

    // Show confirmation dialog
    setShowSaveConfirm(true);
  }, [exercises, showToast, isReadOnly]);

  // Execute actual save after confirmation
  const handleSave = useCallback(async () => {
    if (isReadOnly) return;
    setShowSaveConfirm(false);
    setIsSaving(true);
    setSaveProgress({ current: 0, total: sessions.length });
    setSessionSaveStatus({}); // Reset status

    // Filter out empty PDF names (defensive, should already be filtered)
    const validExercises = exercises.filter(hasExerciseSource);

    // Build API format with remarks encoding
    const apiExercises = validExercises.map((ex) => ({
      exercise_type: ex.exercise_type,
      pdf_name: ex.pdf_name || null,
      url: ex.url || null,
      url_title: ex.url_title || null,
      page_start: ex.page_mode === 'simple' && ex.page_start ? parseInt(ex.page_start, 10) : null,
      page_end: ex.page_mode === 'simple' && ex.page_end ? parseInt(ex.page_end, 10) : null,
      remarks: combineExerciseRemarks(ex.page_mode === 'custom' ? ex.complex_pages : '', ex.remarks) || null,
      // Answer file fields
      answer_pdf_name: ex.answer_pdf_name || null,
      answer_page_start: ex.answer_page_mode === 'simple' && ex.answer_page_start ? parseInt(ex.answer_page_start, 10) : null,
      answer_page_end: ex.answer_page_mode === 'simple' && ex.answer_page_end ? parseInt(ex.answer_page_end, 10) : null,
      answer_remarks: combineExerciseRemarks(ex.answer_page_mode === 'custom' ? ex.answer_complex_pages : '', '') || null,
    }));

    let successCount = 0;
    let failCount = 0;

    // Save to each session with progress tracking
    // Use concurrency limit of 5 to avoid overwhelming the server
    const CONCURRENCY = 5;
    for (let i = 0; i < sessions.length; i += CONCURRENCY) {
      const batch = sessions.slice(i, i + CONCURRENCY);

      // Mark batch as saving
      setSessionSaveStatus(prev => {
        const next = { ...prev };
        batch.forEach(s => { next[s.id] = 'saving'; });
        return next;
      });

      const results = await Promise.allSettled(
        batch.map(session =>
          sessionsAPI.saveExercises(session.id, exerciseType, apiExercises, { append: true })
            .then(updated => {
              updateSessionInCache(updated);
              return { sessionId: session.id, success: true };
            })
            .catch(err => {
              throw { sessionId: session.id, error: err };
            })
        )
      );

      // Update status for each result
      setSessionSaveStatus(prev => {
        const next = { ...prev };
        results.forEach((result, idx) => {
          const sessionId = batch[idx].id;
          if (result.status === 'fulfilled') {
            next[sessionId] = 'success';
            successCount++;
          } else {
            next[sessionId] = 'error';
            failCount++;
          }
        });
        return next;
      });

      setSaveProgress({ current: Math.min(i + CONCURRENCY, sessions.length), total: sessions.length });
    }

    // Show result toast
    if (failCount === 0) {
      showToast(`Saved ${exerciseType} to ${successCount} session(s)`, 'success');
    } else {
      showToast(`Saved ${successCount}, failed ${failCount}`, 'error');
    }

    // Notify parent if provided
    if (onSave) {
      onSave(sessions.map(s => s.id), validExercises);
    }

    setIsSaving(false);
    setSaveProgress(null);
    setSessionSaveStatus({}); // Clear status after close
    setExercises([]); // Reset for next use
    setIsDirty(false);
    setValidationErrors([]);
    setShowPasteConfirm(false);
    onClose();
  }, [sessions, exerciseType, exercises, onSave, onClose, showToast, isReadOnly]);

  const addExercise = useCallback(() => {
    setExercises((prev) => [...prev, createExercise(exerciseType)]);
    setIsDirty(true);
    shouldFocusNewRef.current = true;
  }, [exerciseType]);

  // Handle manual browse for answer file
  const handleBrowseAnswer = useCallback((clientId: string) => {
    setBrowsingForAnswerClientId(clientId);
    setAnswerFolderTreeOpen(true);
  }, []);

  // Handle answer file selected from folder picker
  const handleAnswerFileSelected = useCallback((path: string, pages?: string) => {
    if (browsingForAnswerClientId) {
      setExercises(prev => prev.map(ex => {
        if (ex.clientId !== browsingForAnswerClientId) return ex;

        // Build the updates
        const updates: Partial<ExerciseFormItem> = { answer_pdf_name: path };

        // Apply page selection if provided
        if (pages) {
          const pageFields = getPageFieldsFromSelection(parsePageInput(pages));
          if (pageFields) {
            updates.answer_page_mode = pageFields.page_mode;
            updates.answer_page_start = pageFields.page_start;
            updates.answer_page_end = pageFields.page_end;
            updates.answer_complex_pages = pageFields.complex_pages;
          }
        }

        return { ...ex, ...updates };
      }));
      setIsDirty(true);
      setBrowsingForAnswerClientId(null);
    }
  }, [browsingForAnswerClientId, setIsDirty]);

  const updateExercise = (
    index: number,
    field: keyof ExerciseFormItem,
    value: string
  ) => {
    setExercises((prev) =>
      prev.map((ex, i) => (i === index ? { ...ex, [field]: value } : ex))
    );
    setIsDirty(true);
    // Clear validation errors for this field when user edits it
    if (['page_start', 'page_end', 'complex_pages'].includes(field)) {
      setValidationErrors((prev) => prev.filter((e) => !(e.index === index && e.field === field)));
    }
  };

  // Apply page fields from a selection to an exercise row
  const applyPageFields = (index: number, pageFields: ReturnType<typeof getPageFieldsFromSelection>) => {
    updateExercise(index, "page_mode", pageFields?.page_mode ?? "simple");
    updateExercise(index, "page_start", pageFields?.page_start ?? "");
    updateExercise(index, "page_end", pageFields?.page_end ?? "");
    updateExercise(index, "complex_pages", pageFields?.complex_pages ?? "");
  };

  // Check if a field has validation error
  const hasFieldError = useCallback(
    (index: number, field: ExerciseValidationError['field']) =>
      validationErrors.some((e) => e.index === index && e.field === field),
    [validationErrors]
  );

  // Handle paste - auto-convert Windows drive paths to alias paths
  const handlePasteConvert = useCallback(async (
    e: React.ClipboardEvent<HTMLInputElement>,
    index: number
  ) => {
    const pastedText = extractUrlFromPaste(e.clipboardData.getData('text').trim());

    // Check if pasted text is a URL → switch to URL mode
    if (isUrl(pastedText)) {
      e.preventDefault();
      setExercises(prev => prev.map((ex, i) => i === index ? { ...ex, url: pastedText, pdf_name: "", url_title: "" } : ex));
      setIsDirty(true);
      sessionsAPI.fetchUrlMetadata(pastedText, sessions[0]?.id).then(res => {
        if (res.title) {
          setExercises(prev => prev.map((ex, i) => i === index && ex.url === pastedText ? { ...ex, url_title: res.title } : ex));
        }
      }).catch(() => {});
      return;
    }

    // Check if Windows path with drive letter (e.g., "Z:\path" or Z:\path)
    const driveMatch = pastedText.match(/^["']?([A-Za-z]):[\\\/]/);
    if (!driveMatch) return; // Let default paste happen

    e.preventDefault();

    // Clean quotes and normalize separators (forward slashes to backslashes)
    const cleanPath = pastedText.replace(/^["']|["']$/g, '').replace(/\//g, '\\');

    // Convert to alias path if mapping exists
    const convertedPath = await convertToAliasPath(cleanPath);
    updateExercise(index, "pdf_name", convertedPath);
  }, []);

  // Handle file browse for PDF selection
  const handleBrowseFile = useCallback((index: number) => {
    setBrowsingForIndex(index);
    setFolderPickerOpen(true);
  }, []);

  // Handle file selected from folder picker (single file)
  const handleFileSelected = useCallback((path: string, pages?: string) => {
    if (browsingForIndex !== null) {
      updateExercise(browsingForIndex, "pdf_name", path);
      if (pages) {
        applyPageFields(browsingForIndex, getPageFieldsFromSelection(parsePageInput(pages)));
      }

      setBrowsingForIndex(null);
    }
  }, [browsingForIndex]);

  // Handle batch file selection from folder picker (multi-select)
  const handleBatchAddFromBrowse = useCallback((selections: FileSelection[]) => {
    if (selections.length === 0) return;

    if (browsingForIndex !== null) {
      const first = selections[0];
      // First selection goes to the current row
      updateExercise(browsingForIndex, "pdf_name", first.path);
      if (first.pages) {
        applyPageFields(browsingForIndex, getPageFieldsFromSelection(parsePageInput(first.pages)));
      }

      // Additional selections create new rows
      if (selections.length > 1) {
        const newExercises = selections.slice(1).map((sel) =>
          createExerciseFromSelection(exerciseType, sel.path, parsePageInput(sel.pages))
        );
        setExercises((prev) => insertExercisesAfterIndex(prev, browsingForIndex!, newExercises));
        setIsDirty(true);
      }

      setBrowsingForIndex(null);
    }
    setFolderPickerOpen(false);
  }, [browsingForIndex, exerciseType]);

  // Handle Paperless search
  const handlePaperlessSearch = useCallback((index: number) => {
    setSearchingForIndex(index);
    setPaperlessSearchOpen(true);
  }, []);

  // Handle file selected from Paperless search (single select)
  const handlePaperlessSelected = useCallback((path: string, pageSelection?: PageSelection) => {
    if (searchingForIndex !== null) {
      updateExercise(searchingForIndex, "pdf_name", path);
      applyPageFields(searchingForIndex, getPageFieldsFromSelection(pageSelection));

      setSearchingForIndex(null);
    }
  }, [searchingForIndex]);

  // Handle multiple files selected from Paperless search
  const handlePaperlessMultiSelect = useCallback((selections: Array<{ path: string; pageSelection?: PageSelection }>) => {
    if (selections.length === 0) return;

    if (searchingForIndex !== null) {
      const first = selections[0];
      // First selection goes to the current row
      updateExercise(searchingForIndex, "pdf_name", first.path);
      applyPageFields(searchingForIndex, getPageFieldsFromSelection(first.pageSelection));

      // Additional selections create new rows
      if (selections.length > 1) {
        const newExercises = selections.slice(1).map(({ path, pageSelection }) =>
          createExerciseFromSelection(exerciseType, path, pageSelection)
        );
        setExercises((prev) => insertExercisesAfterIndex(prev, searchingForIndex!, newExercises));
        setIsDirty(true);
      }

      setSearchingForIndex(null);
    }
  }, [searchingForIndex, exerciseType]);

  // Drag and drop handlers
  const handleDragOver = useCallback((e: React.DragEvent<HTMLDivElement>, index: number) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDraggingOver(index);
  }, []);

  const handleDragLeave = useCallback((e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDraggingOver(null);
  }, []);

  const handleDrop = useCallback((e: React.DragEvent<HTMLDivElement>, index: number) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDraggingOver(null);

    const files = Array.from(e.dataTransfer.files);
    if (files.length === 0) return;

    // Filter to only PDF files
    const pdfFiles = files.filter(f => f.name.toLowerCase().endsWith('.pdf'));
    if (pdfFiles.length === 0) return;

    if (pdfFiles.length === 1) {
      // Single file: search by filename
      setSearchFilename(pdfFiles[0].name);
      setSearchForIndex(index);
      setFileSearchOpen(true);
    } else {
      // Multiple files: batch search
      setSearchFilenames(pdfFiles.map(f => f.name));
      setSearchForIndex(index);
      setBatchSearchOpen(true);
    }
  }, []);

  // Handle file selected from search modal (single file)
  const handleSearchFileSelected = useCallback((path: string) => {
    if (searchForIndex !== null) {
      updateExercise(searchForIndex, "pdf_name", path);
      setSearchForIndex(null);
    }
    setFileSearchOpen(false);
    setSearchFilename("");
  }, [searchForIndex]);

  // Handle batch file search results
  const handleBatchSearchFilesSelected = useCallback((paths: string[]) => {
    if (paths.length === 0 || searchForIndex === null) {
      setBatchSearchOpen(false);
      setSearchFilenames([]);
      setSearchForIndex(null);
      return;
    }

    // First path fills the drop target row
    updateExercise(searchForIndex, "pdf_name", paths[0]);

    // Remaining paths create new exercise rows after drop target
    if (paths.length > 1) {
      const newExercises = paths.slice(1).map((path) => createExercise(exerciseType, path));
      setExercises(prev => insertExercisesAfterIndex(prev, searchForIndex!, newExercises));
      setIsDirty(true);
    }

    setBatchSearchOpen(false);
    setSearchFilenames([]);
    setSearchForIndex(null);
  }, [searchForIndex, exerciseType]);

  // Export the current form without saving assignments or changing its dirty state.
  const draftGroups = useCallback(() => {
    const errors = exercises.flatMap((ex, index) => ex.pdf_name.trim() ? validateExercisePageRange(ex, index) : []);
    setValidationErrors(errors);
    if (errors.length) {
      showToast(`Row ${errors[0].index + 1}: ${errors[0].message}`, 'error');
      return [];
    }
    return groupExercisesByStudent(sessions, exerciseType, exercises);
  }, [exercises, sessions, exerciseType, showToast]);

  const handlePrintAll = useCallback(async () => {
    if (bulkOutputRunning.current) return;
    const groups = draftGroups();
    if (!groups.length) return;
    bulkOutputRunning.current = true;
    setPrintAllState('loading');
    try {
      const error = await bulkPrintAllStudents(groups);
      if (error) showToast(printErrorMessage(error), 'error');
    } catch {
      showToast(printErrorMessage('print_failed'), 'error');
    } finally {
      setPrintAllState('idle');
      bulkOutputRunning.current = false;
    }
  }, [draftGroups, showToast]);

  const handleDownloadAll = useCallback(async () => {
    if (bulkOutputRunning.current) return;
    const groups = draftGroups();
    if (!groups.length) return;
    bulkOutputRunning.current = true;
    setDownloadAllState('loading');
    try {
      const result = await bulkDownloadByStudent(groups);
      const parts: string[] = [];
      if (result.succeeded > 0) parts.push(`${result.succeeded} downloaded`);
      if (result.failed > 0) parts.push(`${result.failed} failed`);
      if (result.skipped > 0) parts.push(`${result.skipped} had no exercises`);
      showToast(`${exerciseType} download: ${parts.join(', ')}`, result.failed > 0 ? 'error' : 'success');
    } finally {
      setDownloadAllState('idle');
      bulkOutputRunning.current = false;
    }
  }, [draftGroups, exerciseType, showToast]);

  // Focus new exercise input after render
  useEffect(() => {
    if (shouldFocusNewRef.current && newExerciseInputRef.current) {
      newExerciseInputRef.current.focus();
      shouldFocusNewRef.current = false;
    }
  }, [exercises.length]);

  // Keyboard shortcuts
  useEffect(() => {
    if (!isOpen) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      // The anchored confirmation owns its buttons and keyboard focus.
      if (document.querySelector('[data-exercise-delete-confirmation]')) return;

      if (playgroundTarget !== null) {
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); }
        return;
      }

      // Handle close confirmation with Escape - MUST be at TOP
      if (showCloseConfirm) {
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          cancelClose();
          return;
        }
      }

      // Handle save confirmation with Enter/Escape - MUST be at TOP
      if (showSaveConfirm) {
        if (e.key === 'Enter') {
          e.preventDefault();
          e.stopPropagation();
          handleSave();
          return;
        }
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          setShowSaveConfirm(false);
          return;
        }
      }

      // Handle paste confirmation with Enter/Escape
      if (showPasteConfirm) {
        if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); handlePasteConfirm(); return; }
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setShowPasteConfirm(false); return; }
      }

      if (showBulkDeleteConfirm && (e.key === 'Enter' || e.key === 'Escape')) {
        e.preventDefault(); e.stopPropagation();
        if (e.key === 'Enter') handleBulkDeleteConfirm();
        else setShowBulkDeleteConfirm(false);
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.key === 'c' && selectedIndices.size) {
        e.preventDefault(); handleCopyExercises(); return;
      }

      // Handle delete confirmation with Enter/Escape when pending
      if (pendingDeleteIndex !== null) {
        if (e.key === 'Enter') {
          e.preventDefault();
          e.stopPropagation();
          confirmDelete();
          return;
        }
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          cancelDelete();
          return;
        }
      }

      // Cmd/Ctrl+Enter or Cmd/Ctrl+S - Save
      if ((e.metaKey || e.ctrlKey) && (e.key === 'Enter' || e.key === 's')) {
        e.preventDefault();
        if (exercises.length > 0 && !isSaving && !showSaveConfirm) {
          initiateSave();
        }
        return;
      }

      // Ctrl+V / Cmd+V - Paste exercises from clipboard
      if ((e.metaKey || e.ctrlKey) && e.key === 'v') {
        const isInputFocused = document.activeElement?.tagName === 'INPUT' || document.activeElement?.tagName === 'TEXTAREA';
        if (!isInputFocused && !isReadOnly && !isSaving && getExerciseClipboard()) {
          e.preventDefault();
          handlePasteRequest();
          return;
        }
      }

      // Alt/Option+N - Add new exercise
      if (e.altKey && e.key === 'n') {
        e.preventDefault();
        if (!isReadOnly && !isSaving) addExercise();
        return;
      }

      // Alt/Option+Backspace - Delete focused row (with confirmation)
      if (e.altKey && e.key === 'Backspace' && selectedIndices.size) {
        e.preventDefault(); handleBulkDeleteRequest(); return;
      }
      if (e.altKey && e.key === 'Backspace' && !isReadOnly && !isSaving && focusedRowIndex !== null) {
        e.preventDefault();
        if (pendingDeleteIndex === focusedRowIndex) {
          // Already pending confirmation, confirm it
          confirmDelete();
        } else {
          // First press, request confirmation
          requestDelete(focusedRowIndex);
        }
        return;
      }

      // General Escape handler - triggers close attempt and blocks propagation
      // This prevents sessions page from deselecting sessions when modal is open
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        handleCloseAttempt();
        return;
      }

      // Block all keyboard events from reaching parent page handlers.
      e.stopPropagation();
    };

    // Use capture phase to intercept before modal's handlers
    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [isOpen, playgroundTarget, initiateSave, handleSave, addExercise, handlePasteRequest, handlePasteConfirm, showPasteConfirm, focusedRowIndex, pendingDeleteIndex, confirmDelete, cancelDelete, requestDelete, cancelClose, handleCloseAttempt, exercises.length, isSaving, showSaveConfirm, showCloseConfirm, showBulkDeleteConfirm, handleBulkDeleteConfirm, selectedIndices, handleCopyExercises, handleBulkDeleteRequest, isReadOnly]);

  const sortedSessions = useMemo(
    () => [...sessions].sort((a, b) =>
      (a.school_student_id || '').localeCompare(b.school_student_id || '')
    ),
    [sessions]
  );

  // The same-class check. The ordinary modal's two suggestion strips are
  // about one class, so they only appear here when everyone selected could
  // share one. Trending is looked up by school and grade alone, so that is
  // all it needs. School Progress also needs the same stream, because the
  // school's timeline is kept per stream, and the same date, because the
  // school week and the test window both come from the date and the sessions
  // list can show several days at once. When the check passes, the first
  // session stands in for the rest.
  const standIn = sessions[0];
  const sameGradeAtSchool =
    !!standIn?.school &&
    !!standIn.grade &&
    sessions.every((s) => s.school === standIn.school && s.grade === standIn.grade);
  const sameClassToday =
    sameGradeAtSchool &&
    sessions.every(
      (s) =>
        (s.lang_stream || null) === (standIn.lang_stream || null) &&
        s.session_date === standIn.session_date
    );
  const addSuggested = (path: string, answerPath?: string) => {
    setExercises((prev) => [...prev, createExercise(exerciseType, path, answerPath)]);
    setIsDirty(true);
  };

  const isCW = exerciseType === "CW";
  const title = isCW ? "Classwork" : "Homework";
  const Icon = isCW ? PenTool : Home;

  const inputClass = exerciseInputClass;

  return (
    <Modal
      isOpen={isOpen}
      onClose={handleCloseAttempt}
      title={
        <div className="flex items-center gap-2">
          <span className={cn(
            "p-1.5 rounded",
            isCW ? "bg-red-100 dark:bg-red-900/30" : "bg-blue-100 dark:bg-blue-900/30"
          )}>
            <Icon className={cn(
              "h-4 w-4",
              isCW ? "text-red-600 dark:text-red-400" : "text-blue-600 dark:text-blue-400"
            )} />
          </span>
          <span>Bulk {title}</span>
        </div>
      }
      size="lg"
      footer={
        <div className="flex flex-wrap justify-between items-center gap-3">
          <span className="text-xs text-ink-subtle">
            {isReadOnly ? "Read-only" : isDirty ? "Unsaved changes" : "Draft"}
          </span>
          <div className="flex gap-3">
            <Button onClick={handleCloseAttempt} disabled={isSaving}>
              Cancel
            </Button>
            <Button variant="primary" onClick={initiateSave} disabled={isReadOnly || isSaving || exercises.length === 0}>
              {isSaving && saveProgress
                ? `Saving ${saveProgress.current}/${saveProgress.total}...`
                : isSaving
                  ? "Saving..."
                  : `Assign to ${sessions.length} session${sessions.length > 1 ? 's' : ''}`}
            </Button>
          </div>
        </div>
      }
    >
      <div className={cn(styles.modal, "space-y-4")}>
        <ExerciseTutorWarning sessions={sessions} />
        {/* Selected Sessions Header */}
        <div className={cn(styles.studentHeader, "bg-tint rounded-lg p-3")}>
          <details open={isSaving || Object.keys(sessionSaveStatus).length > 0 || undefined}>
          <summary className="cursor-pointer text-sm font-medium text-ink-heading">
            Assigning {title.toLowerCase()} to {sessions.length} session{sessions.length > 1 ? 's' : ''}
            <span className="ml-2 text-xs text-accent-ink" aria-live="polite">{exercises.length} exercise{exercises.length === 1 ? "" : "s"}</span>
          </summary>
          <div className="mt-2 flex flex-wrap gap-2 max-h-24 overflow-y-auto">
            {sortedSessions.map((s) => {
              const status = sessionSaveStatus[s.id];
              return (
                <div
                  key={s.id}
                  className={cn(
                    "flex items-center gap-1.5 px-2 py-1 rounded text-xs shadow-sm",
                    status === 'success' ? "bg-green-50 dark:bg-green-900/20" :
                    status === 'error' ? "bg-red-50 dark:bg-red-900/20" :
                    "bg-field-fill"
                  )}
                >
                  {status === 'saving' && <Loader2 className="h-3 w-3 animate-spin text-amber-700" />}
                  {status === 'success' && <Check className="h-3 w-3 text-green-700" />}
                  {status === 'error' && <XCircle className="h-3 w-3 text-red-600" />}
                  <span className="text-gray-500 dark:text-gray-400">{s.school_student_id}</span>
                  <span className="font-medium text-gray-900 dark:text-gray-100">{s.student_name}</span>
                  {s.grade && (
                    <GradeBadge className="px-1 py-0.5 rounded text-[11px] text-gray-800" grade={s.grade} langStream={s.lang_stream} />
                  )}
                </div>
              );
            })}
          </div>
          </details>
        </div>

        {!isReadOnly && sameGradeAtSchool && (
          <TrendingCoursewareSection
            exerciseType={exerciseType}
            grade={standIn.grade}
            school={standIn.school}
            location={standIn.location}
            onAdd={addSuggested}
          />
        )}
        {!isReadOnly && sameClassToday && (
          <CurriculumSuggestionSection session={standIn} onAdd={addSuggested} forGroup />
        )}

        {/* Summer Materials - lang-aware quick assign for same-grade summer sessions */}
        <SummerBulkAssignSection sessions={sessions} exerciseType={exerciseType} />

        <div className={cn(styles.toolbar, "border-t border-line pt-4")}>
          <h3 className="text-base font-semibold text-ink-heading">Exercises <span className="ml-1 text-xs font-normal text-ink-subtle">{exercises.length}</span></h3>
          <div className={styles.toolbarActions}>
            {exercises.some(ex => ex.pdf_name.trim()) && <div className={styles.outputActions} role="group" aria-label="Exercise files">
              <Button onClick={handlePrintAll} loading={printAllState === 'loading'} disabled={downloadAllState === 'loading'} icon={Printer} className="w-8 px-0 pointer-coarse:min-h-11 pointer-coarse:min-w-11 pointer-coarse:after:hidden" aria-label="Print all" title="Print all" />
              <Button onClick={handleDownloadAll} loading={downloadAllState === 'loading'} disabled={printAllState === 'loading'} icon={Download} className="w-8 px-0 pointer-coarse:min-h-11 pointer-coarse:min-w-11 pointer-coarse:after:hidden" aria-label="Download all" title="Download all" />
            </div>}
            <Button onClick={addExercise} disabled={isReadOnly || isSaving} icon={Plus} iconClassName="text-accent-ink" aria-label={`Add ${title.toLowerCase()}`}>Add</Button>
          </div>
        </div>
        <ExerciseSelectionBar total={exercises.length} selected={selectedIndices.size} clipboard={clipboardData} readOnly={isReadOnly} busy={isSaving}
          onToggleAll={toggleSelectAll} onCopy={handleCopyExercises} onPaste={handlePasteRequest} onDelete={handleBulkDeleteRequest} />
        {showBulkDeleteConfirm && <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-red-200 bg-red-50 p-3 dark:border-red-800 dark:bg-red-950/50">
          <span className="text-sm text-red-700 dark:text-red-300">Delete {selectedIndices.size} selected exercises?</span>
          <div className="flex gap-2"><Button variant="quiet" size="sm" onClick={() => setShowBulkDeleteConfirm(false)}>Cancel</Button><Button variant="danger" size="sm" onClick={handleBulkDeleteConfirm}>Delete</Button></div>
        </div>}

        {/* Paste Confirmation Dialog */}
        {showPasteConfirm && clipboardData && (
          <div className="flex items-center justify-between gap-3 px-4 py-3 rounded-lg bg-paper border border-line">
            <div className="flex items-center gap-2 min-w-0">
              <Clipboard className="h-4 w-4 text-accent-ink flex-shrink-0" />
              <span className="text-sm text-foreground">
                Paste {clipboardData.exercises.length} exercise{clipboardData.exercises.length !== 1 ? 's' : ''}
                {clipboardData.sourceStudentName ? ` from ${clipboardData.sourceStudentName}` : ''}?
              </span>
            </div>
            <div className="flex gap-2 flex-shrink-0">
              <Button variant="quiet" size="sm" onClick={() => setShowPasteConfirm(false)}>
                Cancel
              </Button>
              <Button size="sm" icon={Clipboard} iconClassName="text-accent-ink" onClick={handlePasteConfirm}>
                Paste
              </Button>
            </div>
          </div>
        )}

        {/* Exercises List */}
        {exercises.length === 0 ? (
          <div className={cn(
            "text-center py-8 text-sm border border-dashed border-line rounded-lg text-ink-subtle"
          )}>
            <p>No exercises in this draft yet.</p>
            {!isReadOnly && <Button className="mt-3" icon={Plus} onClick={addExercise}>Add exercise</Button>}
          </div>
        ) : (<>
          <Reorder.Group
            axis="y"
            values={exercises.map(ex => ex.clientId)}
            onReorder={(newOrder) => {
              if (isReadOnly || isSaving) return;
              const reordered = newOrder.map(id => exercises.find(ex => ex.clientId === id)!);
              setExercises(reordered);
              setIsDirty(true);
              setSelectedIndices(new Set());
            }}
            className="space-y-3 rounded-lg bg-paper p-2 sm:p-3"
          >
            {exercises.map((exercise, index) => (
              <ReorderableItem key={exercise.clientId} value={exercise.clientId}>
                {(dragControls) => (
              <div
                data-exercise-row=""
                onDragOver={(e) => handleDragOver(e, index)}
                onDragLeave={handleDragLeave}
                onDrop={(e) => handleDrop(e, index)}
                className={cn(
                  "p-3 rounded-lg border border-line bg-raised transition-colors",
                  styles.exerciseRow,
                  selectedIndices.has(index) && "ring-1 ring-primary border-primary",
                  isDraggingOver === index && "ring-2 ring-primary border-dashed bg-wash"
                )}
              >
                <div className="space-y-2">
                  {/* Row 1: Drag handle, PDF path, action buttons, delete */}
                  <div className={styles.sourceRow}>
                    <div className="flex items-center gap-1 shrink-0">
                    {/* Drag handle for reordering */}
                    {!isReadOnly && <div
                      className="flex-shrink-0 cursor-grab active:cursor-grabbing touch-none p-0.5"
                      onPointerDown={(e) => { if (!isSaving) dragControls.start(e); }}
                    >
                      <GripVertical className="h-4 w-4 text-gray-500 dark:text-gray-400" />
                    </div>}

                    <input type="checkbox" className="h-4 w-4 shrink-0 accent-primary" aria-label="Select exercise" checked={selectedIndices.has(index)} disabled={isSaving}
                      onChange={() => setSelectedIndices(previous => { const next = new Set(previous); if (next.has(index)) next.delete(index); else next.add(index); return next; })} />
                    </div>
                    {/* Resource input (PDF path or URL) */}
                    <div className={cn(styles.source, "relative min-w-0")}>
                      {exercise.url && (
                        <YouTubeThumbnail url={exercise.url} className="absolute left-2 top-[8px]" fallbackIcon={<Globe className="absolute left-2 top-[8px] h-3.5 w-3.5 text-blue-600 dark:text-blue-400 pointer-events-none" />} />
                      )}
                      <ExerciseSourceField
                        ref={index === exercises.length - 1 ? newExerciseInputRef : undefined}
                        type="text"
                        readOnly={isReadOnly || isSaving}
                        value={exercise.url || exercise.pdf_name}
                        onChange={(e) => {
                          const val = e.target.value;
                          if (isUrl(val)) {
                            setExercises(prev => prev.map((ex, i) => i === index ? { ...ex, url: val, pdf_name: "" } : ex));
                          } else {
                            setExercises(prev => prev.map((ex, i) => i === index ? { ...ex, pdf_name: val, url: "" } : ex));
                          }
                          setIsDirty(true);
                        }}
                        onPaste={(e) => handlePasteConvert(e, index)}
                        onFocus={() => setFocusedRowIndex(index)}
                        onActivate={() => setFocusedRowIndex(index)}
                        placeholder={isDraggingOver === index ? "Drop PDF here to search..." : "PDF path or URL (drag & drop supported)"}
                        className={cn(
                          inputClass,
                          "text-xs w-full transition-all",
                          exercise.url && "pl-7",
                          isDraggingOver === index && "border-amber-400"
                        )}
                      />
                      {exercise.url && (
                        <input
                          type="text"
                          value={exercise.url_title}
                          onChange={(e) => { updateExercise(index, "url_title", e.target.value); setIsDirty(true); }}
                          placeholder="Title (auto-fetched or type manually)"
                          aria-label="Link title"
                          className={cn(inputClass, "mt-1 text-xs")}
                        />
                      )}
                    </div>

                    {/* File action buttons (hidden for URL exercises) */}
                    {exercise.url ? (
                      <IconButton
                        label="Open URL in new tab"
                        icon={ExternalLink}
                        size="sm"
                        iconClassName="text-blue-600 dark:text-blue-400"
                        onClick={() => window.open(exercise.url, '_blank')}
                        className="flex-shrink-0"
                      />
                    ) : (
                      <>
                        <ExerciseActionButtons
                          hasPdfName={!!exercise.pdf_name}
                          canBrowseFiles={canBrowseFiles}
                          fileActionState={fileActionState[exercise.clientId]}
                          onPaperlessSearch={() => handlePaperlessSearch(index)}
                          onBrowseFile={() => handleBrowseFile(index)}
                          onOpenFile={() => handleOpenFile(exercise.clientId, exercise.pdf_name)}
                          onPrintFile={() => handlePrintFile(exercise)}
                        />
                        {!exercise.pdf_name && <ResourceBrowseDropdown onPlayground={isReadOnly || isSaving ? undefined : () => setPlaygroundTarget(exercise.clientId)} />}
                        {isOpen && playgroundTarget === exercise.clientId && <PlaygroundPicker sessions={sessions} onSelect={addPlaygroundActivities} onClose={() => setPlaygroundTarget(null)} />}
                      </>
                    )}

                    {/* Delete button with inline confirmation */}
                    <ExerciseDeleteButton
                      isPending={pendingDeleteIndex === index}
                      onRequestDelete={() => requestDelete(index)}
                      onConfirmDelete={confirmDelete}
                      onCancelDelete={cancelDelete}
                    />
                  </div>

                  {/* Row 2: Page Range Mode Selection (hidden for URL-only exercises) */}
                  {!exercise.url && (
                  <div className="flex gap-2 items-start">
                    {/* Spacer matching row 1 drag handle */}
                    <div className="w-5 shrink-0" />

                    {/* Page Range Section with Radio Toggle */}
                    <div className="flex-1 min-w-0 space-y-1">
                      <ExercisePageRangeInput
                        radioName={`page-mode-${index}`}
                        pageMode={exercise.page_mode}
                        pageStart={exercise.page_start}
                        pageEnd={exercise.page_end}
                        complexPages={exercise.complex_pages}
                        onPageModeChange={(mode) => updateExercise(index, "page_mode", mode)}
                        onPageStartChange={(value) => updateExercise(index, "page_start", value)}
                        onPageEndChange={(value) => updateExercise(index, "page_end", value)}
                        onComplexPagesChange={(value) => updateExercise(index, "complex_pages", value)}
                        onFocus={() => setFocusedRowIndex(index)}
                        inputClass={inputClass}
                        pageStartError={hasFieldError(index, 'page_start')}
                        pageEndError={hasFieldError(index, 'page_end')}
                        complexPagesError={hasFieldError(index, 'complex_pages')}
                      />

                      {/* Remarks row */}
                      <div className="flex items-center gap-2">
                        <span className="text-xs text-gray-500 dark:text-gray-400 w-14 shrink-0">Remarks:</span>
                        <input
                          type="text"
                          value={exercise.remarks}
                          onChange={(e) => updateExercise(index, "remarks", e.target.value)}
                          onFocus={() => setFocusedRowIndex(index)}
                          placeholder="Optional notes"
                          className={cn(inputClass, "h-7 px-2 text-xs flex-1")}
                        />
                      </div>

                      {/* Answer Section - Shared Component */}
                      <ExerciseAnswerSection
                        clientId={exercise.clientId}
                        index={index}
                        radioNamePrefix="bulk-exercise"
                        pdfName={exercise.pdf_name}
                        exercisePageMode={exercise.page_mode}
                        exercisePageStart={exercise.page_start}
                        exercisePageEnd={exercise.page_end}
                        exerciseComplexPages={exercise.complex_pages}
                        answerPdfName={exercise.answer_pdf_name}
                        answerPageMode={exercise.answer_page_mode}
                        answerPageStart={exercise.answer_page_start}
                        answerPageEnd={exercise.answer_page_end}
                        answerComplexPages={exercise.answer_complex_pages}
                        onAnswerChange={(field, value) => updateExercise(index, field, value)}
                        onBrowseAnswer={() => handleBrowseAnswer(exercise.clientId)}
                        onFocus={() => setFocusedRowIndex(index)}
                        inputClass={inputClass}
                        canBrowseFiles={canBrowseFiles}
                        autoSearch={isOpen && !(isReadOnly || isSaving)}
                        readOnly={isReadOnly || isSaving}
                        onAnswerFound={(source, answerPath) => {
                          if (isReadOnly || isSaving) return;
                          setExercises(prev => fillExerciseAnswer(prev, exercise.clientId, source, answerPath));
                          setIsDirty(true);
                        }}
                      />
                    </div>
                  </div>
                  )}
                </div>
              </div>
                )}
              </ReorderableItem>
            ))}
          </Reorder.Group>
          {/* Bottom add row */}
          <button
            type="button"
            onClick={addExercise}
            disabled={isReadOnly || isSaving}
            className="w-full flex items-center justify-center gap-1.5 py-2 text-sm rounded border border-dashed border-line text-accent-ink hover:bg-tint transition-colors"
          >
            <Plus className="h-4 w-4" />
            Add {title.toLowerCase()}
          </button>
        </>)}
      </div>

      {/* Folder Tree Modal */}
      <FolderTreeModal
        isOpen={folderPickerOpen}
        onClose={() => {
          setFolderPickerOpen(false);
          setBrowsingForIndex(null);
        }}
        onFileSelected={handleFileSelected}
        onFilesSelected={handleBatchAddFromBrowse}
        allowMultiSelect={true}
        initialPath={browsingForIndex !== null ? exercises[browsingForIndex]?.pdf_name : undefined}
      />

      {/* Answer File Browser Modal */}
      <FolderTreeModal
        isOpen={answerFolderTreeOpen}
        onClose={() => {
          setAnswerFolderTreeOpen(false);
          setBrowsingForAnswerClientId(null);
        }}
        onFileSelected={handleAnswerFileSelected}
        allowMultiSelect={false}
        initialPath={browsingForAnswerClientId
          ? exercises.find(ex => ex.clientId === browsingForAnswerClientId)?.answer_pdf_name || exercises.find(ex => ex.clientId === browsingForAnswerClientId)?.pdf_name
          : undefined
        }
      />

      {/* Paperless Search Modal */}
      <PaperlessSearchModal
        isOpen={paperlessSearchOpen}
        onClose={() => {
          setPaperlessSearchOpen(false);
          setSearchingForIndex(null);
        }}
        onSelect={handlePaperlessSelected}
        multiSelect
        onMultiSelect={handlePaperlessMultiSelect}
      />

      {/* File Search Modal (single file from drag-drop) */}
      <FileSearchModal
        isOpen={fileSearchOpen}
        onClose={() => {
          setFileSearchOpen(false);
          setSearchFilename("");
          setSearchForIndex(null);
        }}
        filename={searchFilename}
        onFileSelected={handleSearchFileSelected}
      />

      {/* Batch File Search Modal (multiple files from drag-drop) */}
      <FileSearchModal
        isOpen={batchSearchOpen}
        onClose={() => {
          setBatchSearchOpen(false);
          setSearchFilenames([]);
          setSearchForIndex(null);
        }}
        filenames={searchFilenames}
        onFilesSelected={handleBatchSearchFilesSelected}
      />

      {/* Save Confirmation Dialog - uses createPortal to render outside Modal */}
      {showSaveConfirm && typeof document !== 'undefined' && createPortal(
        <div className="fixed inset-0 z-[10000] flex items-center justify-center p-4 bg-black/50">
          <div className="bg-paper border-2 border-line-strong rounded-lg shadow-xl p-6 w-full max-w-[450px]">
            <h3 className="text-lg font-semibold text-gray-900 dark:text-gray-100 mb-2">
              Confirm bulk assignment
            </h3>
            <p className="text-sm text-gray-600 dark:text-gray-400 mb-4">
              Assign {exercises.filter(hasExerciseSource).length} exercise(s) to {sessions.length} session(s)?
            </p>
            <div className="mb-4">
              <ExerciseTutorWarning sessions={sessions} />
            </div>
            <div className="text-xs text-gray-500 dark:text-gray-400 mb-4 max-h-32 overflow-y-auto">
              <div className="font-medium mb-1">Sessions:</div>
              <div className="flex flex-wrap gap-1">
                {sortedSessions.map(s => (
                  <span key={s.id} className="px-1.5 py-0.5 bg-gray-100 dark:bg-gray-700 rounded">
                    {s.school_student_id} {s.student_name}
                  </span>
                ))}
              </div>
            </div>
            <div className="flex justify-end gap-3">
              <Button onClick={() => setShowSaveConfirm(false)}>
                Cancel
              </Button>
              <Button variant="primary" onClick={handleSave}>
                Confirm
              </Button>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* Close Confirmation Dialog - uses createPortal to render above modal */}
      {showCloseConfirm && typeof document !== 'undefined' && createPortal(
        <div className="fixed inset-0 z-[10000] flex items-center justify-center p-4 bg-black/50">
          <div className="bg-paper border-2 border-line-strong rounded-lg shadow-xl p-6 w-full max-w-[400px]">
            <p className="text-sm text-gray-700 dark:text-gray-300 mb-4">
              You have unsaved changes. Discard them?
            </p>
            <div className="flex justify-end gap-2">
              <Button onClick={cancelClose}>
                Cancel
              </Button>
              <Button variant="danger" onClick={confirmDiscard}>
                Discard
              </Button>
            </div>
          </div>
        </div>,
        document.body
      )}
    </Modal>
  );
}
