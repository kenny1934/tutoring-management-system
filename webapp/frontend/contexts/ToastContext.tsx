"use client";

import { createContext, useContext, useState, useCallback, useEffect, useMemo, useRef, ReactNode } from "react";
import { createPortal } from "react-dom";
import { motion, AnimatePresence } from "framer-motion";
import { CheckCircle2, XCircle, Info, X } from "lucide-react";
import { ABOVE_OVERLAYS_Z } from "@/hooks/useOverlayLayer";
import { cn, formatError } from "@/lib/utils";
import { useHaptic } from "@/lib/useHaptic";

interface ToastAction {
  label: string;
  onClick: () => void;
}

interface Toast {
  id: string;
  message: string;
  type: "success" | "error" | "info";
  action?: ToastAction;
}

interface ToastOptions {
  persistent?: boolean;  // If true, toast won't auto-dismiss
}

interface ToastContextType {
  showToast: (message: string, type?: "success" | "error" | "info", action?: ToastAction, options?: ToastOptions) => string;
  /** Show an error toast with automatic formatting of the error message */
  showError: (error: unknown, fallback?: string) => string;
  dismissToast: (id: string) => void;
}

const ToastContext = createContext<ToastContextType | undefined>(undefined);

const TOAST_DURATION = 3000;

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [isMounted, setIsMounted] = useState(false);
  const haptic = useHaptic();
  const hapticRef = useRef(haptic);
  hapticRef.current = haptic;

  // Use useEffect to set mounted state to avoid hydration mismatch
  useEffect(() => {
    setIsMounted(true);
  }, []);

  const showToast = useCallback((
    message: string,
    type: "success" | "error" | "info" = "success",
    action?: ToastAction,
    options?: ToastOptions
  ) => {
    const id = `${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;

    // Haptic feedback synced with toast appearance
    if (type === "success") hapticRef.current.trigger("success");
    else if (type === "error") hapticRef.current.trigger("error");

    setToasts((prev) => [...prev, { id, message, type, action }]);

    // Only auto-dismiss if not persistent
    if (!options?.persistent) {
      const duration = action ? 10000 : TOAST_DURATION;
      setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, duration);
    }

    return id;  // Return ID for manual dismissal
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const showError = useCallback((error: unknown, fallback?: string) => {
    const message = formatError(error, fallback);
    return showToast(message, "error");
  }, [showToast]);

  const getIcon = (type: Toast["type"]) => {
    switch (type) {
      case "success":
        return <CheckCircle2 className="h-5 w-5 text-green-700" />;
      case "error":
        return <XCircle className="h-5 w-5 text-red-600" />;
      case "info":
        return <Info className="h-5 w-5 text-blue-600" />;
    }
  };

  const getStyles = (type: Toast["type"]) => {
    switch (type) {
      case "success":
        return "bg-green-50 dark:bg-green-900/30 border-green-200 dark:border-green-800";
      case "error":
        return "bg-red-50 dark:bg-red-900/30 border-red-200 dark:border-red-800";
      case "info":
        return "bg-blue-50 dark:bg-blue-900/30 border-blue-200 dark:border-blue-800";
    }
  };

  const getAriaLive = (type: Toast["type"]): "assertive" | "polite" => {
    // Errors should interrupt screen readers immediately
    return type === "error" ? "assertive" : "polite";
  };

  const getRole = (type: Toast["type"]): "alert" | "status" => {
    // Error toasts get alert role, others get status
    return type === "error" ? "alert" : "status";
  };

  return (
    <ToastContext.Provider value={useMemo(() => ({ showToast, showError, dismissToast }), [showToast, showError, dismissToast])}>
      {children}
      {isMounted &&
        createPortal(
          <div
            // Above any depth of stacked overlay: a confirm dialog's scrim
            // would otherwise cover the toast reporting what it just did.
            style={{ zIndex: ABOVE_OVERLAYS_Z }}
            className="fixed bottom-[calc(1rem+var(--app-bottom-inset))] right-4 flex flex-col gap-2 pointer-events-none"
            data-lesson-frame-interactive
            aria-label="Notifications"
          >
            <AnimatePresence mode="popLayout">
              {toasts.map((toast) => (
                <motion.div
                  key={toast.id}
                  role={getRole(toast.type)}
                  aria-live={getAriaLive(toast.type)}
                  aria-atomic="true"
                  initial={{ opacity: 0, y: 20, scale: 0.95 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: -10, scale: 0.95 }}
                  transition={{ duration: 0.2, ease: [0.4, 0, 0.2, 1] }}
                  className={cn(
                    "pointer-events-auto flex items-center gap-3 px-4 py-3 rounded-lg border shadow-lg min-w-[280px] max-w-[400px]",
                    getStyles(toast.type)
                  )}
                >
                  <span aria-hidden="true">{getIcon(toast.type)}</span>
                  <span className="flex-1 text-sm font-medium text-gray-900 dark:text-gray-100">
                    {toast.message}
                  </span>
                  {toast.action && (
                    <button
                      onClick={() => {
                        toast.action?.onClick();
                        dismissToast(toast.id);
                      }}
                      className="px-2 py-1 text-xs font-medium rounded bg-gray-200 dark:bg-gray-700 hover:bg-gray-300 dark:hover:bg-gray-600 transition-colors text-gray-700 dark:text-gray-200"
                    >
                      {toast.action.label}
                    </button>
                  )}
                  <button
                    onClick={() => dismissToast(toast.id)}
                    className="p-1 rounded hover:bg-black/5 dark:hover:bg-white/10 transition-colors"
                    aria-label="Dismiss notification"
                  >
                    <X className="h-4 w-4 text-gray-500" aria-hidden="true" />
                  </button>
                </motion.div>
              ))}
            </AnimatePresence>
          </div>,
          document.body
        )}
    </ToastContext.Provider>
  );
}

export function useToast() {
  const context = useContext(ToastContext);
  if (context === undefined) {
    throw new Error("useToast must be used within a ToastProvider");
  }
  return context;
}
