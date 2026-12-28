/**
 * ToastProvider + useToast — transient notification system.
 *
 * Toasts stack bottom-right, above the status bar, and auto-dismiss after
 * 4 seconds that the person can see, except a sticky one. Types: success,
 * error, info, warning. Each toast carries a colored dot + message + dismiss
 * button.
 *
 * For a screen reader: two live regions are always in the page, so a toast
 * is read when it arrives (a region added together with its text is often
 * not read). An error goes to the `alert` region, which interrupts; the rest
 * go to the polite `status` region. Both are marked `data-live-region`, so
 * an open Modal does not make them inert.
 *
 * A toast stays while the pointer or the focus is on the stack (WCAG
 * 2.2.1), and while the tab is hidden: the end of a long import is often
 * there. Its time goes on from where it stopped.
 *
 * Usage:
 *   const toast = useToast();
 *   toast.success("432 features imported");
 *   toast.error("Failed to save");
 *
 * Design: drafting-room feedback — brief, precise, unobtrusive. The
 * cartographer glances at it and keeps working.
 */

import React, {
  createContext,
  useContext,
  useState,
  useCallback,
  useEffect,
  useRef,
} from "react";

import styles from "../styles/Toast.module.css";

import { Button } from "./Button";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type ToastKind = "success" | "error" | "info" | "warning";

interface ToastItem {
  id: number;
  kind: ToastKind;
  message: string;
  /** True during exit animation; removed after animation completes. */
  exiting: boolean;
  /** Stays until dismissed; the cap on the stack does not remove it. */
  sticky?: boolean;
  /** A button beside the message, for example Cancel on a running import. */
  action?: ToastAction;
}

export interface ToastAction {
  label: string;
  onClick: () => void;
}

export interface ToastOptions {
  /** Stays until dismissed; for work that still runs, or a lasting problem. */
  sticky?: boolean;
  action?: ToastAction;
}

/** A sticky toast for work in progress. */
export interface ProgressToast {
  update: (message: string) => void;
  close: () => void;
}

interface ToastContextValue {
  /** Queue a toast. Returns the id for early dismissal. */
  add: (kind: ToastKind, message: string, options?: ToastOptions) => number;
  /** Change the message of a toast that is shown. */
  update: (id: number, message: string) => void;
  dismiss: (id: number) => void;
}

// ---------------------------------------------------------------------------
// Context
// ---------------------------------------------------------------------------

const ToastContext = createContext<ToastContextValue | null>(null);

let nextId = 1;

/** How long a toast stays, not counting the time that it is paused. */
const TOAST_MS = 4000;

/** What stops the time of every toast. */
interface Pauses {
  /** The pointer is on the stack. */
  hover: boolean;
  /** The focus is in the stack. */
  focus: boolean;
  /** The tab is hidden, so nobody can read a toast. */
  hidden: boolean;
}

const isPaused = (p: Pauses): boolean => p.hover || p.focus || p.hidden;

/** A toast's auto-dismiss: the time it has left, and its timer if running. */
interface Countdown {
  left: number;
  startedAt: number;
  timer: ReturnType<typeof setTimeout> | null;
  done: () => void;
}

function start(c: Countdown): void {
  if (c.timer === null) {
    c.startedAt = Date.now();
    c.timer = setTimeout(c.done, c.left);
  }
}

function stop(c: Countdown): void {
  if (c.timer !== null) {
    clearTimeout(c.timer);
    c.timer = null;
    c.left = Math.max(0, c.left - (Date.now() - c.startedAt));
  }
}

// ---------------------------------------------------------------------------
// Provider
// ---------------------------------------------------------------------------

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  /** Each running toast's timer, and the time it has left. */
  const timersRef = useRef<Map<number, Countdown>>(new Map());
  const pausedRef = useRef<Pauses>({
    hover: false,
    focus: false,
    hidden: false,
  });
  const exitTimersRef = useRef<Set<ReturnType<typeof setTimeout>>>(new Set());
  // Work that ends after an unmount (an import, for example) can still close
  // its toast. It must not start a timer that outlives the provider.
  const mountedRef = useRef(true);

  const dismiss = useCallback((id: number) => {
    // Clear any pending auto-dismiss timer.
    const countdown = timersRef.current.get(id);
    if (countdown) {
      stop(countdown);
      timersRef.current.delete(id);
    }

    if (!mountedRef.current) {
      return;
    }
    setToasts((prev) =>
      prev.map((t) => (t.id === id ? { ...t, exiting: true } : t)),
    );

    // Remove after exit animation. Kept with the other timers, so an
    // unmount cancels it.
    const exit = setTimeout(() => {
      exitTimersRef.current.delete(exit);
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 160);
    exitTimersRef.current.add(exit);
  }, []);

  const add = useCallback(
    (kind: ToastKind, message: string, options: ToastOptions = {}): number => {
      const id = nextId++;
      if (!mountedRef.current) {
        return id;
      }

      setToasts((prev) => [
        ...prev,
        { id, kind, message, exiting: false, ...options },
      ]);

      // Auto-dismiss after 4 seconds, unless the work is still running.
      if (!options.sticky) {
        const countdown: Countdown = {
          left: TOAST_MS,
          startedAt: 0,
          timer: null,
          done: () => dismiss(id),
        };
        timersRef.current.set(id, countdown);
        if (!isPaused(pausedRef.current)) {
          start(countdown);
        }
      }

      return id;
    },
    [dismiss],
  );

  const update = useCallback((id: number, message: string) => {
    if (!mountedRef.current) {
      return;
    }
    setToasts((prev) => prev.map((t) => (t.id === id ? { ...t, message } : t)));
  }, []);

  // Cleanup timers on unmount.
  useEffect(() => {
    const timers = timersRef.current;
    const exitTimers = exitTimersRef.current;
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      timers.forEach(stop);
      exitTimers.forEach((t) => clearTimeout(t));
    };
  }, []);

  // Cap at 5 toasts. A sticky one never goes. The oldest that is no error
  // goes first, but not the newest toast: nobody has seen that one yet.
  useEffect(() => {
    const staying = toasts.filter((t) => !t.exiting);
    if (staying.length > 5) {
      const extra =
        staying.slice(0, -1).find((t) => !t.sticky && t.kind !== "error") ??
        staying.find((t) => !t.sticky);
      if (extra) {
        dismiss(extra.id);
      }
    }
  }, [toasts, dismiss]);

  const setPaused = useCallback((part: keyof Pauses, on: boolean) => {
    const paused = pausedRef.current;
    const was = isPaused(paused);
    paused[part] = on;
    const now = isPaused(paused);
    if (was !== now) {
      timersRef.current.forEach(now ? stop : start);
    }
  }, []);

  useEffect(() => {
    const onVisibility = () =>
      setPaused("hidden", document.visibilityState === "hidden");
    onVisibility(); // a tab can be hidden from the start
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, [setPaused]);

  const shown = (kind: "alert" | "status") =>
    toasts
      .filter((t) => (t.kind === "error") === (kind === "alert"))
      .map((t) => (
        <div
          key={t.id}
          className={[styles.toast, t.exiting ? styles.toastOut : ""]
            .filter(Boolean)
            .join(" ")}
          data-testid={`toast-${t.kind}`}
        >
          <span
            className={[
              styles.dot,
              t.kind === "success" ? styles.dotSuccess : "",
              t.kind === "error" ? styles.dotError : "",
              t.kind === "info" ? styles.dotInfo : "",
              t.kind === "warning" ? styles.dotWarning : "",
            ]
              .filter(Boolean)
              .join(" ")}
          />
          <span className={styles.message}>{t.message}</span>
          {t.action && (
            <Button
              size="sm"
              data-testid="toast-action"
              onClick={t.action.onClick}
            >
              {t.action.label}
            </Button>
          )}
          <Button
            variant="ghost-icon"
            size="sm"
            onClick={() => dismiss(t.id)}
            aria-label="Dismiss"
          >
            ×
          </Button>
        </div>
      ));

  // Stable context identity: consumers hang effects off useToast()'s
  // callbacks (e.g. MapEditor's persistence wiring) — a fresh value object
  // per render would re-fire all of them on every toast.
  const contextValue = React.useMemo(
    () => ({ add, update, dismiss }),
    [add, update, dismiss],
  );

  return (
    <ToastContext.Provider value={contextValue}>
      {children}
      <div
        className={styles.container}
        data-testid="toast-container"
        data-live-region
        onMouseEnter={() => setPaused("hover", true)}
        onMouseLeave={() => setPaused("hover", false)}
        onFocus={() => setPaused("focus", true)}
        onBlur={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
            setPaused("focus", false);
          }
        }}
      >
        <div
          className={styles.region}
          role="status"
          aria-live="polite"
          data-testid="toast-status"
        >
          {shown("status")}
        </div>
        <div
          className={styles.region}
          role="alert"
          aria-live="assertive"
          data-testid="toast-alert"
        >
          {shown("alert")}
        </div>
      </div>
    </ToastContext.Provider>
  );
}

// ---------------------------------------------------------------------------
// Hook
// ---------------------------------------------------------------------------

export function useToast() {
  const ctx = useContext(ToastContext);
  if (!ctx) {
    throw new Error("useToast must be used within a ToastProvider");
  }

  return {
    success: useCallback((msg: string) => ctx.add("success", msg), [ctx]),
    error: useCallback((msg: string) => ctx.add("error", msg), [ctx]),
    info: useCallback((msg: string) => ctx.add("info", msg), [ctx]),
    warning: useCallback((msg: string) => ctx.add("warning", msg), [ctx]),
    /** A sticky info toast with a Cancel button, until `close`. */
    progress: useCallback(
      (msg: string, onCancel: () => void): ProgressToast => {
        const id = ctx.add("info", msg, {
          sticky: true,
          action: { label: "Cancel", onClick: onCancel },
        });
        return {
          update: (next) => ctx.update(id, next),
          close: () => ctx.dismiss(id),
        };
      },
      [ctx],
    ),
    /** A sticky error with a way out; stays until the returned call. */
    problem: useCallback(
      (msg: string, action: ToastAction): (() => void) => {
        const id = ctx.add("error", msg, { sticky: true, action });
        return () => ctx.dismiss(id);
      },
      [ctx],
    ),
    dismiss: ctx.dismiss,
  };
}
