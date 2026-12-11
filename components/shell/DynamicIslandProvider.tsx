"use client";

import {
  createContext,
  useContext,
  useEffect,
  useId,
  useMemo,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import type { BackTarget } from "@/components/shell/routeMeta";

export type IslandPrimaryAction = {
  label: string;
  shortLabel?: string;
  href?: string;
  download?: boolean;
  scroll?: boolean;
  onClick?: () => void;
  ariaHaspopup?: "dialog";
  icon?: "plus" | "arrow" | "print" | "mail" | "none";
};

export type IslandNoticeTone = "success" | "error" | "warning" | "info" | "loading";

export type IslandStatusTone = "neutral" | "info" | "warning" | "success" | "danger";

export type IslandStatusBadge = {
  label: string;
  tone?: IslandStatusTone;
  pulse?: boolean;
  title?: string;
};

export type IslandNoticeAction = {
  label: string;
  href: string;
};

export type IslandNoticeInput = {
  id?: string;
  tone: IslandNoticeTone;
  message: string;
  detail?: string;
  /** Optional quick-navigation pill rendered inside the notice (e.g. "ไปที่แผนเดิม"). */
  action?: IslandNoticeAction;
  /** Morph the entire Dynamic Island capsule into an alert even when scrolled down. */
  prominent?: boolean;
  /** Duration in ms before auto-dismiss. Pass 0 to keep until replaced/dismissed. */
  durationMs?: number;
};

export type IslandNotice = {
  id: string;
  tone: IslandNoticeTone;
  message: string;
  detail?: string;
  action?: IslandNoticeAction;
  prominent?: boolean;
  durationMs: number;
  createdAt: number;
};

export type PageIslandConfig = {
  /** Hide the global Dynamic Island on this page (e.g. InspectionRunnerView has its own island). */
  disabled?: boolean;
  /** Keep the island visible even near the top of the page. */
  alwaysVisible?: boolean;
  /** Custom scroll threshold in px before the island springs in (default 56). */
  enterThresholdPx?: number;
  /** Override the route's default back target (pass null to hide back button). */
  back?: BackTarget | null;
  /** Main title shown in the compact capsule. */
  title?: string;
  /** Optional compact badge/counter next to the title (e.g. "42 รายการ"). */
  countLabel?: string;
  /** Optional status pill shown in the compact capsule (e.g. document workflow state). */
  statusBadge?: IslandStatusBadge;
  /** Expand automatically on desktop mouse hover when expandedContent is provided (default true). */
  expandOnHover?: boolean;
  /** Hide the dedicated expand toggle button (useful when hover-to-expand is primary). */
  hideExpandButton?: boolean;
  /** Trigger button style for the expandable drawer. */
  expandIcon?: "search" | "filter";
  /** Accessible label for the expand toggle button. */
  expandLabel?: string;
  /** Number of active filters (shows ember indicator badge on the compact pill). */
  activeFilterCount?: number;
  /** Short summary shown when filters are active (e.g. `"PUMA"`). */
  filterSummary?: string;
  /** Secondary quick action button shown next to primaryAction inside the compact pill. */
  secondaryAction?: IslandPrimaryAction;
  /** Primary quick action button inside the compact pill (e.g. "+ เพิ่มรุ่น"). */
  primaryAction?: IslandPrimaryAction;
  /** Content rendered inside the expanded morphing overlay panel. */
  expandedContent?: ReactNode;
};

type IslandSnapshot = {
  token: string | null;
  config: PageIslandConfig | null;
  expanded: boolean;
  notice: IslandNotice | null;
};

type IslandStore = {
  getSnapshot: () => IslandSnapshot;
  subscribe: (listener: () => void) => () => void;
  register: (token: string, config: PageIslandConfig) => void;
  unregister: (token: string) => void;
  setExpanded: (next: boolean | ((prev: boolean) => boolean)) => void;
  collapse: () => void;
  notify: (input: IslandNoticeInput) => string;
  dismissNotice: (id?: string) => void;
};

const EMPTY_SNAPSHOT: IslandSnapshot = {
  token: null,
  config: null,
  expanded: false,
  notice: null,
};

/** Default auto-dismiss duration per tone (0 = persistent until replaced/dismissed). */
export function defaultNoticeDuration(tone: IslandNoticeTone): number {
  switch (tone) {
    case "loading":
      return 0;
    case "error":
      return 6000;
    case "warning":
      return 5000;
    case "success":
    case "info":
    default:
      return 4500;
  }
}

let noticeSeq = 0;

export function createIslandStore(): IslandStore {
  let snapshot: IslandSnapshot = EMPTY_SNAPSHOT;
  let dismissTimer: ReturnType<typeof setTimeout> | null = null;
  const listeners = new Set<() => void>();

  function emit() {
    listeners.forEach((listener) => listener());
  }

  function clearTimer() {
    if (dismissTimer !== null) {
      clearTimeout(dismissTimer);
      dismissTimer = null;
    }
  }

  return {
    getSnapshot: () => snapshot,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    register: (token, config) => {
      snapshot = { ...snapshot, token, config };
      emit();
    },
    unregister: (token) => {
      if (snapshot.token !== token) return;
      snapshot = { ...snapshot, token: null, config: null, expanded: false };
      emit();
    },
    setExpanded: (next) => {
      const nextExpanded = typeof next === "function" ? next(snapshot.expanded) : next;
      if (nextExpanded === snapshot.expanded) return;
      snapshot = { ...snapshot, expanded: nextExpanded };
      emit();
    },
    collapse: () => {
      if (!snapshot.expanded) return;
      snapshot = { ...snapshot, expanded: false };
      emit();
    },
    notify: (input) => {
      clearTimer();
      const id = input.id ?? `island-notice-${++noticeSeq}`;
      const durationMs = input.durationMs ?? defaultNoticeDuration(input.tone);
      const notice: IslandNotice = {
        id,
        tone: input.tone,
        message: input.message,
        detail: input.detail,
        action: input.action,
        prominent: input.prominent,
        durationMs,
        createdAt: Date.now(),
      };
      // Collapse any open filter drawer so the live status morphs cleanly into focus.
      snapshot = { ...snapshot, expanded: false, notice };
      emit();
      if (durationMs > 0) {
        dismissTimer = setTimeout(() => {
          dismissTimer = null;
          if (snapshot.notice?.id === id) {
            snapshot = { ...snapshot, notice: null };
            emit();
          }
        }, durationMs);
      }
      return id;
    },
    dismissNotice: (id) => {
      if (!snapshot.notice) return;
      if (id && snapshot.notice.id !== id) return;
      clearTimer();
      snapshot = { ...snapshot, notice: null };
      emit();
    },
  };
}

const DynamicIslandContext = createContext<IslandStore | null>(null);

export function DynamicIslandProvider({ children }: { children: ReactNode }) {
  const store = useMemo(() => createIslandStore(), []);

  return (
    <DynamicIslandContext.Provider value={store}>
      {children}
    </DynamicIslandContext.Provider>
  );
}

/** Subscribe to the global Dynamic Island snapshot (used by DynamicIsland shell). */
export function useDynamicIslandState() {
  const store = useContext(DynamicIslandContext);
  const snapshot = useSyncExternalStore(
    store ? store.subscribe : () => () => {},
    store ? store.getSnapshot : () => EMPTY_SNAPSHOT,
    () => EMPTY_SNAPSHOT,
  );
  return {
    config: snapshot.config,
    expanded: snapshot.expanded,
    notice: snapshot.notice,
    setExpanded: store?.setExpanded,
    collapse: store?.collapse,
    notify: store?.notify,
    dismissNotice: store?.dismissNotice,
  };
}

/** Imperative controls (notify / dismiss / collapse / toggle) without subscribing to re-renders. */
export function useDynamicIslandActions() {
  const store = useContext(DynamicIslandContext);
  return useMemo(
    () => ({
      collapse: () => store?.collapse(),
      setExpanded: (next: boolean | ((prev: boolean) => boolean)) => store?.setExpanded(next),
      notify: (input: IslandNoticeInput) => store?.notify(input) ?? "",
      dismissNotice: (id?: string) => store?.dismissNotice(id),
    }),
    [store],
  );
}

/**
 * Declaratively configure the app-wide Dynamic Island for the current page.
 * Updating this component notifies only the DynamicIsland shell (never re-renders the page tree).
 */
export function PageIsland(props: PageIslandConfig) {
  const store = useContext(DynamicIslandContext);
  const token = useId();

  useEffect(() => {
    if (!store) return;
    store.register(token, props);
  });

  useEffect(() => {
    if (!store) return;
    return () => {
      store.unregister(token);
    };
  }, [store, token]);

  return null;
}
