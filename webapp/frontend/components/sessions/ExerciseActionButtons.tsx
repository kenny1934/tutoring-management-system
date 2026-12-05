"use client";

import { type ReactNode } from "react";
import { Search, FolderOpen, ExternalLink, Printer, Loader2, XCircle } from "lucide-react";
import { Button } from "@/components/controls";

type FileActionState = { open?: 'loading' | 'error'; print?: 'loading' | 'error'; message?: string };

interface ExerciseActionButtonsProps {
  hasPdfName: boolean;
  canBrowseFiles: boolean;
  fileActionState?: FileActionState;
  onPaperlessSearch: () => void;
  onBrowseFile: () => void;
  onOpenFile: () => void;
  onPrintFile: () => void;
}

interface ActionItem {
  label: string;
  icon: ReactNode;
  onClick: () => void;
  disabled?: boolean;
}

export function ExerciseActionButtons({
  hasPdfName,
  canBrowseFiles,
  fileActionState,
  onPaperlessSearch,
  onBrowseFile,
  onOpenFile,
  onPrintFile,
}: ExerciseActionButtonsProps) {
  // Build actions array (shared between mobile & desktop)
  const actions: ActionItem[] = [
    {
      label: "Search courseware",
      icon: <Search className="h-4 w-4 text-ink-subtle" />,
      onClick: onPaperlessSearch,
    },
  ];

  if (canBrowseFiles) {
    actions.push({
      label: "Browse files",
      icon: <FolderOpen className="h-4 w-4 text-gray-500 dark:text-gray-400" />,
      onClick: onBrowseFile,
    });

    if (hasPdfName) {
      actions.push({
        label: fileActionState?.open === 'loading' && fileActionState?.message
          ? fileActionState.message : "Open PDF",
        icon: fileActionState?.open === 'loading'
          ? <Loader2 className="h-4 w-4 text-gray-500 animate-spin" />
          : fileActionState?.open === 'error'
          ? <XCircle className="h-4 w-4 text-red-600" />
          : <ExternalLink className="h-4 w-4 text-gray-500 dark:text-gray-400" />,
        onClick: onOpenFile,
        disabled: fileActionState?.open === 'loading',
      });
      actions.push({
        label: fileActionState?.print === 'loading' && fileActionState?.message
          ? fileActionState.message : "Print PDF",
        icon: fileActionState?.print === 'loading'
          ? <Loader2 className="h-4 w-4 text-gray-500 animate-spin" />
          : fileActionState?.print === 'error'
          ? <XCircle className="h-4 w-4 text-red-600" />
          : <Printer className="h-4 w-4 text-gray-500 dark:text-gray-400" />,
        onClick: onPrintFile,
        disabled: fileActionState?.print === 'loading',
      });
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-1">
      {actions.map((action) => (
        <Button
          key={action.label}
          onClick={action.onClick}
          disabled={action.disabled}
          className="w-8 shrink-0 px-0 pointer-coarse:min-h-11 pointer-coarse:min-w-11 pointer-coarse:after:hidden"
          title={action.label}
          aria-label={action.label}
        >
          {action.icon}
        </Button>
      ))}
    </div>
  );
}
