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
  scroll?: boolean;
  onClick?: () => void;
  ariaHaspopup?: "dialog";
  icon?: "plus" | "arrow";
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
  /** Trigger button style for the expandable drawer. */
  expandIcon?: "search" | "filter";
  /** Accessible label for the expand toggle button. */
  expandLabel?: string;
  /** Number of active filters (shows ember indicator badge on the compact pill). */
  activeFilterCount?: number;
  /** Short summary shown when filters are active (e.g. `"PUMA"`). */
  filterSummary?: string;
  /** Primary quick action button inside the compact pill (e.g. "+ เพิ่มรุ่น"). */
  primaryAction?: IslandPrimaryAction;
  /** Content rendered inside the expanded morphing overlay panel. */
  expandedContent?: ReactNode;
};

type IslandSnapshot = {
  token: string | null;
  config: PageIslandConfig | null;
  expanded: boolean;
};

type IslandStore = {
  getSnapshot: () => IslandSnapshot;
  subscribe: (listener: () => void) => () => void;
  register: (token: string, config: PageIslandConfig) => void;
  unregister: (token: string) => void;
  setExpanded: (next: boolean | ((prev: boolean) => boolean)) => void;
  collapse: () => void;
};

const EMPTY_SNAPSHOT: IslandSnapshot = { token: null, config: null, expanded: false };

function createIslandStore(): IslandStore {
  let snapshot: IslandSnapshot = EMPTY_SNAPSHOT;
  const listeners = new Set<() => void>();

  function emit() {
    listeners.forEach((listener) => listener());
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
      snapshot = { token, config, expanded: snapshot.expanded };
      emit();
    },
    unregister: (token) => {
      if (snapshot.token !== token) return;
      snapshot = { token: null, config: null, expanded: false };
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
    setExpanded: store?.setExpanded,
    collapse: store?.collapse,
  };
}

/** Imperative controls (collapse / toggle) without subscribing to re-renders. */
export function useDynamicIslandActions() {
  const store = useContext(DynamicIslandContext);
  return useMemo(
    () => ({
      collapse: () => store?.collapse(),
      setExpanded: (next: boolean | ((prev: boolean) => boolean)) => store?.setExpanded(next),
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
