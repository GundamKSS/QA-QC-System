"use client";

import { MailIcon } from "@/components/ui/MailIcon";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { ProgramRole, Role } from "@/lib/auth/types";
import { useReducedMotion } from "@/lib/hooks/useBrowserState";
import { useNetworkSync } from "@/lib/inspections/offline-sync";
import {
  useDynamicIslandState,
  type IslandNotice,
  type IslandNoticeTone,
  type IslandStatusBadge,
  type IslandStatusTone,
} from "@/components/shell/DynamicIslandProvider";
import {
  getBackTarget,
  isIslandSuppressedRoute,
  masterPageTitle,
  pageTitle,
  previousWorkspaceEntry,
  shouldShowAppIsland,
} from "@/components/shell/routeMeta";
import "@/components/shell/dynamic-island-motion.css";

type Props = {
  roles: Role[];
  programRole?: ProgramRole;
};

type WorkspaceNavigation = {
  currentEntry: { index: number } | null;
  entries(): { url: string | null; key: string; index: number }[];
  traverseTo(key: string): { committed: Promise<unknown>; finished: Promise<unknown> };
};

export const ISLAND_HOVER_ENTER_MS = 180;
export const ISLAND_HOVER_LEAVE_MS = 280;

export function canHoverExpandIsland(opts: {
  pointerType: string;
  hasExpandable: boolean;
  expandOnHover?: boolean;
  visible: boolean;
  hasNotice: boolean;
  isSoloNotice: boolean;
}): boolean {
  if (opts.pointerType !== "mouse") return false;
  if (!opts.hasExpandable || opts.expandOnHover === false) return false;
  if (!opts.visible || opts.hasNotice || opts.isSoloNotice) return false;
  return true;
}

function hasFocusedEditableControl(container: HTMLElement | null): boolean {
  if (!container) return false;
  const active = document.activeElement;
  if (!(active instanceof HTMLElement) || !container.contains(active)) return false;
  return active.matches('input, textarea, select, [role="combobox"], [contenteditable="true"]');
}

const STATUS_BADGE_CLASSES: Record<IslandStatusTone, { pill: string; dot: string }> = {
  neutral: {
    pill: "border-carbon-700/60 bg-carbon-900/50 text-ti-200",
    dot: "bg-ti-400",
  },
  info: {
    pill: "border-cyan-600/40 bg-cyan-500/15 text-cyan-700",
    dot: "bg-cyan-500",
  },
  warning: {
    pill: "border-amber-500/45 bg-amber-500/15 text-amber-700",
    dot: "bg-amber-500",
  },
  success: {
    pill: "border-pass/45 bg-pass/15 text-pass",
    dot: "bg-pass",
  },
  danger: {
    pill: "border-fail/45 bg-fail/15 text-fail",
    dot: "bg-fail",
  },
};

function StatusBadgePill({ badge }: { badge: IslandStatusBadge }) {
  const tone = badge.tone ?? "neutral";
  const styles = STATUS_BADGE_CLASSES[tone];
  return (
    <span
      title={badge.title ?? badge.label}
      className={`hidden max-w-36 shrink-0 items-center gap-1.5 rounded-full border px-2 py-0.5 text-[10px] font-semibold sm:inline-flex ${styles.pill}`}
    >
      <span
        aria-hidden="true"
        className={`size-1.5 shrink-0 rounded-full ${styles.dot} ${badge.pulse ? "animate-pulse" : ""}`}
      />
      <span className="truncate">{badge.label}</span>
    </span>
  );
}

function PrimaryActionIcon({ icon }: { icon?: "plus" | "arrow" | "print" | "mail" | "none" }) {
  if (icon === "arrow" || icon === "none") return null;
  if (icon === "mail") return <MailIcon />;
  if (icon === "print") {
    return (
      <svg
        width="14"
        height="14"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.1"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="M6 9V4h12v5" />
        <path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2" />
        <rect x="6" y="14" width="12" height="8" rx="1" />
      </svg>
    );
  }
  return (
    <span aria-hidden="true" className="text-sm leading-none">
      +
    </span>
  );
}

function NoticeIcon({ tone }: { tone: IslandNoticeTone }) {
  if (tone === "success") {
    return (
      <span className="app-island-notice-icon flex size-8 shrink-0 items-center justify-center rounded-full bg-pass/20 text-pass sm:size-9">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M5 13l4 4L19 7" />
        </svg>
      </span>
    );
  }
  if (tone === "error") {
    return (
      <span className="app-island-notice-icon flex size-8 shrink-0 items-center justify-center rounded-full bg-[#dc2626] text-white shadow-xs shadow-red-700/30 sm:size-9">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <circle cx="12" cy="12" r="9" />
          <path d="M12 8v4M12 16h.01" />
        </svg>
      </span>
    );
  }
  if (tone === "warning") {
    return (
      <span className="app-island-notice-icon flex size-8 shrink-0 items-center justify-center rounded-full bg-amber-500/20 text-amber-600 sm:size-9">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M12 9v4M12 17h.01" />
          <path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0Z" />
        </svg>
      </span>
    );
  }
  if (tone === "loading") {
    return (
      <span className="app-island-notice-icon flex size-8 shrink-0 items-center justify-center rounded-full bg-ember-500/20 text-ember-500 sm:size-9">
        <svg className="size-4 animate-spin sm:size-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" aria-hidden="true">
          <circle cx="12" cy="12" r="9" strokeOpacity="0.25" />
          <path d="M12 3a9 9 0 0 1 9 9" strokeLinecap="round" />
        </svg>
      </span>
    );
  }
  return (
    <span className="app-island-notice-icon flex size-8 shrink-0 items-center justify-center rounded-full bg-carbon-700/35 text-ti-100 sm:size-9">
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <circle cx="12" cy="12" r="9" />
        <path d="M12 16v-4M12 8h.01" />
      </svg>
    </span>
  );
}

/**
 * Global floating Dynamic Island anchored at the top center of the workspace.
 * - Stays parked at y = 0 so page heroes and TopAppBar are never duplicated.
 * - Slides in when scrolling down, with controls for the active page.
 * - Morphs into a Live Activity pill whenever a status alert, save confirmation,
 *   or network/sync transition occurs — even at y = 0.
 */
export function DynamicIsland({ roles, programRole }: Props) {
  const pathname = usePathname();
  const router = useRouter();
  const { config, expanded, notice, setExpanded, collapse, notify, dismissNotice } =
    useDynamicIslandState();
  const reducedMotion = useReducedMotion();
  const { status, isOnline, pendingCount, syncingProgress } = useNetworkSync();
  const panelId = useId();
  const islandRef = useRef<HTMLDivElement>(null);
  const expandBtnRef = useRef<HTMLButtonElement>(null);
  const hoverEnterTimerRef = useRef<number | null>(null);
  const hoverLeaveTimerRef = useRef<number | null>(null);
  const expandOriginRef = useRef<"click" | "hover" | null>(null);

  const clearHoverTimers = () => {
    if (hoverEnterTimerRef.current !== null) {
      window.clearTimeout(hoverEnterTimerRef.current);
      hoverEnterTimerRef.current = null;
    }
    if (hoverLeaveTimerRef.current !== null) {
      window.clearTimeout(hoverLeaveTimerRef.current);
      hoverLeaveTimerRef.current = null;
    }
  };

  useEffect(() => {
    return () => {
      if (hoverEnterTimerRef.current !== null) window.clearTimeout(hoverEnterTimerRef.current);
      if (hoverLeaveTimerRef.current !== null) window.clearTimeout(hoverLeaveTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (!expanded) {
      expandOriginRef.current = null;
    }
  }, [expanded]);

  const [scrollState, setScrollState] = useState<{ pathname: string; visible: boolean }>({
    pathname,
    visible: false,
  });
  const [settledExpanded, setSettledExpanded] = useState(false);
  // Keep the exiting notice mounted briefly so the capsule cross-morphs smoothly back to normal.
  const [renderedNotice, setRenderedNotice] = useState<IslandNotice | null>(notice);
  if (notice && notice !== renderedNotice) {
    setRenderedNotice(notice);
  }

  useEffect(() => {
    if (notice || !renderedNotice) return;
    const timer = window.setTimeout(() => setRenderedNotice(null), 540);
    return () => window.clearTimeout(timer);
  }, [notice, renderedNotice]);

  const isOffline = !isOnline || status === "offline";
  const isSyncing = status === "syncing";
  const hasNetworkAlert = isOffline || isSyncing || pendingCount > 0;

  // Bridge network/sync state transitions into Live Activity notices (quiet on healthy initial load).
  const prevNet = useRef<{ offline: boolean; syncing: boolean } | null>(null);
  useEffect(() => {
    if (!notify || !dismissNotice) return;
    const prev = prevNet.current;
    prevNet.current = { offline: isOffline, syncing: isSyncing };
    if (!prev) return;

    if (isOffline && !prev.offline) {
      notify({
        id: "network-sync",
        tone: "warning",
        message: "ออฟไลน์ — บันทึกลงเครื่องอัตโนมัติ",
        detail: pendingCount > 0 ? `รอซิงก์ ${pendingCount} รายการ` : undefined,
      });
    } else if (isSyncing) {
      notify({
        id: "network-sync",
        tone: "loading",
        message: "กำลังซิงก์ข้อมูล…",
        detail: syncingProgress
          ? `${syncingProgress.done}/${syncingProgress.total} รายการ`
          : pendingCount > 0
            ? `${pendingCount} รายการ`
            : undefined,
      });
    } else if (!isOffline && (prev.offline || prev.syncing)) {
      notify({
        id: "network-sync",
        tone: "success",
        message: prev.syncing ? "ซิงก์ข้อมูลครบแล้ว" : "กลับมาออนไลน์แล้ว",
      });
    }
  }, [isOffline, isSyncing, pendingCount, syncingProgress, notify, dismissNotice]);

  const suppressed = Boolean(config?.disabled) || isIslandSuppressedRoute(pathname);
  // Start fading in while the home header is still leaving the viewport.
  const isHome = pathname === "/home";
  const enterThreshold = config?.enterThresholdPx ?? (isHome ? 32 : 56);
  const exitThreshold = Math.max(0, enterThreshold - 28);

  // Allow dropdowns (e.g. SearchSelect) to overflow once the expand transition settles.
  useEffect(() => {
    if (!expanded || notice) return;
    const timer = window.setTimeout(() => setSettledExpanded(true), 220);
    return () => {
      window.clearTimeout(timer);
      setSettledExpanded(false);
    };
  }, [expanded, notice]);

  const allowOverflow = expanded && !notice && settledExpanded;

  // Collapse drawer whenever navigating to a different route.
  useEffect(() => {
    collapse?.();
  }, [pathname, collapse]);

  // Track scroll visibility with hysteresis. Never hide while expanded or focused inside.
  useEffect(() => {
    if (suppressed) return;
    let frame = 0;
    const check = () => {
      frame = 0;
      const y = Math.max(0, window.scrollY);
      const focusedInside = Boolean(islandRef.current?.contains(document.activeElement));
      setScrollState((prev) => {
        const currentVisible = prev.pathname === pathname ? prev.visible : false;
        const nextVisible = focusedInside
          ? true
          : shouldShowAppIsland(currentVisible, y, enterThreshold, exitThreshold);
        if (prev.pathname === pathname && prev.visible === nextVisible) return prev;
        return { pathname, visible: nextVisible };
      });
    };
    const schedule = () => {
      if (!frame) frame = window.requestAnimationFrame(check);
    };
    schedule();
    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule, { passive: true });
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
    };
  }, [pathname, suppressed, enterThreshold, exitThreshold]);

  // Collapse on pointerdown outside the island (without stealing focus or scrolling).
  useEffect(() => {
    if (!expanded || !collapse) return;
    function handlePointerDown(event: Event) {
      if (event.target instanceof Node && !islandRef.current?.contains(event.target)) {
        collapse?.();
      }
    }
    document.addEventListener("pointerdown", handlePointerDown);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
    };
  }, [expanded, collapse]);

  // When expanding via click/keyboard (not hover peek), focus the first search input if present.
  useEffect(() => {
    if (!expanded || notice || expandOriginRef.current === "hover") return;
    const timer = window.setTimeout(() => {
      const input = islandRef.current?.querySelector<HTMLInputElement>(
        '.app-island-expansion input[type="search"], .app-island-expansion input[type="text"]',
      );
      input?.focus({ preventScroll: true });
    }, 80);
    return () => window.clearTimeout(timer);
  }, [expanded, notice]);

  const defaultBack = useMemo(() => getBackTarget(pathname, roles, programRole), [pathname, roles, programRole]);
  const defaultTitle = useMemo(
    () => masterPageTitle(pathname) ?? pageTitle(pathname, roles, programRole),
    [pathname, roles, programRole],
  );

  // Never collide with InspectionStepIsland on `/inspections/[id]`
  if (suppressed && !notice && !renderedNotice) return null;
  if (Boolean(config?.disabled) || /^\/inspections\/[^/]+$/i.test(pathname)) return null;

  const backTarget = config?.back === undefined ? defaultBack : config.back;
  const title = config?.title ?? defaultTitle;
  const hasExpandable = Boolean(config?.expandedContent);
  const activeFilters = config?.activeFilterCount ?? 0;
  const filterSummary = config?.filterSummary?.trim() || "";
  const secondaryAction = config?.secondaryAction;
  const secondaryActionTone = secondaryAction?.icon === "mail"
    ? "app-mail-action"
    : "border border-cyan-600/40 bg-cyan-500/15 text-cyan-700 hover:bg-cyan-600 hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-600";
  const primaryAction = config?.primaryAction;
  const showExpandButton = hasExpandable && !config?.hideExpandButton;
  const hasNotice = Boolean(notice);
  const isScrollVisible = scrollState.pathname === pathname && scrollState.visible;

  const visible =
    hasNotice ||
    Boolean(config?.alwaysVisible) ||
    expanded ||
    isScrollVisible;

  const isProminentNotice =
    Boolean(renderedNotice?.prominent) &&
    (hasNotice || (!isScrollVisible && !expanded && !config?.alwaysVisible));
  // At y = 0 (normal bar parked) or when prominent, morph the whole capsule into a notice pill; otherwise expand sideways!
  const isSoloNotice =
    Boolean(renderedNotice) &&
    (isProminentNotice || (!isScrollVisible && !expanded && !config?.alwaysVisible));
  const showSideWing = hasNotice && !isSoloNotice;
  const activeTone = notice?.tone ?? (isSoloNotice && !visible ? renderedNotice?.tone : undefined);
  const hasRichControls = Boolean(
    hasExpandable || primaryAction || secondaryAction || config?.statusBadge,
  );
  const hoverExpandEnabled = config?.expandOnHover !== false;

  function handlePointerEnter(event: React.PointerEvent<HTMLDivElement>) {
    if (event.pointerType !== "mouse") return;
    if (hoverLeaveTimerRef.current !== null) {
      window.clearTimeout(hoverLeaveTimerRef.current);
      hoverLeaveTimerRef.current = null;
    }
    if (expanded) return;
    if (
      !canHoverExpandIsland({
        pointerType: event.pointerType,
        hasExpandable,
        expandOnHover: hoverExpandEnabled,
        visible,
        hasNotice,
        isSoloNotice,
      })
    ) {
      return;
    }
    if (hoverEnterTimerRef.current !== null) {
      window.clearTimeout(hoverEnterTimerRef.current);
    }
    hoverEnterTimerRef.current = window.setTimeout(() => {
      hoverEnterTimerRef.current = null;
      expandOriginRef.current = "hover";
      setExpanded?.(true);
    }, ISLAND_HOVER_ENTER_MS);
  }

  function handlePointerLeave(event: React.PointerEvent<HTMLDivElement>) {
    if (event.pointerType !== "mouse") return;
    if (hoverEnterTimerRef.current !== null) {
      window.clearTimeout(hoverEnterTimerRef.current);
      hoverEnterTimerRef.current = null;
    }
    if (!expanded || expandOriginRef.current !== "hover") return;
    if (hasFocusedEditableControl(islandRef.current)) {
      // User started typing or selecting inside the hover-opened panel — keep it pinned.
      expandOriginRef.current = "click";
      return;
    }
    if (hoverLeaveTimerRef.current !== null) {
      window.clearTimeout(hoverLeaveTimerRef.current);
    }
    hoverLeaveTimerRef.current = window.setTimeout(() => {
      hoverLeaveTimerRef.current = null;
      if (expandOriginRef.current !== "hover") return;
      if (hasFocusedEditableControl(islandRef.current)) {
        expandOriginRef.current = "click";
        return;
      }
      expandOriginRef.current = null;
      collapse?.();
    }, ISLAND_HOVER_LEAVE_MS);
  }

  function handleCollapseWithFocus() {
    clearHoverTimers();
    expandOriginRef.current = null;
    expandBtnRef.current?.focus({ preventScroll: true });
    collapse?.();
  }

  function scrollToTop() {
    window.scrollTo({ top: 0, behavior: reducedMotion ? "auto" : "smooth" });
  }

  return (
    <div
      className="app-island-anchor fixed inset-x-0 z-40 px-3 sm:left-[80px] sm:px-6 print:hidden"
      data-visible={visible ? "true" : "false"}
      aria-hidden={!visible}
      inert={!visible}
    >
      <div
        ref={islandRef}
        className="inspection-glass-surface app-dynamic-island relative mx-auto border border-carbon-700/75"
        data-visible={visible ? "true" : "false"}
        data-expanded={!isSoloNotice && expanded && hasExpandable ? "true" : "false"}
        data-rich={hasRichControls ? "true" : "false"}
        data-filtered={activeFilters > 0 ? "true" : "false"}
        data-status={config?.statusBadge ? "true" : "false"}
        data-dual-action={secondaryAction && primaryAction ? "true" : "false"}
        data-has-back={backTarget ? "true" : "false"}
        data-notice={activeTone}
        data-notice-side={showSideWing ? "true" : "false"}
        data-notice-solo={isSoloNotice ? "true" : "false"}
        data-notice-prominent={isProminentNotice ? "true" : "false"}
        onPointerEnter={handlePointerEnter}
        onPointerLeave={handlePointerLeave}
        onFocusCapture={(event) => {
          if (
            expanded &&
            expandOriginRef.current === "hover" &&
            event.target instanceof HTMLElement &&
            event.target.matches('input, textarea, select, [role="combobox"], [contenteditable="true"]')
          ) {
            expandOriginRef.current = "click";
          }
        }}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            if (notice) {
              event.preventDefault();
              dismissNotice?.(notice.id);
            } else if (expanded) {
              event.preventDefault();
              handleCollapseWithFocus();
            }
          }
        }}
      >
        {isSoloNotice && renderedNotice ? (
          /* Solo / Prominent Notice Pill */
          <div
            key={`${renderedNotice.id}-${renderedNotice.createdAt}`}
            role={renderedNotice.tone === "error" || renderedNotice.tone === "warning" ? "alert" : "status"}
            aria-live={renderedNotice.tone === "error" || renderedNotice.tone === "warning" ? "assertive" : "polite"}
            className="app-island-notice-enter relative flex min-h-12 items-center gap-2.5 overflow-hidden rounded-[inherit] py-2 pl-3 pr-2 sm:gap-3 sm:py-2.5 sm:pl-3.5 sm:pr-2.5"
          >
            <NoticeIcon tone={renderedNotice.tone} />
            <div className="min-w-0 flex-1 py-0.5">
              <p className="app-island-notice-title text-sm leading-snug font-bold break-words text-ti-50 sm:text-[15px]">{renderedNotice.message}</p>
              {renderedNotice.detail && (
                <p className="app-island-notice-detail mt-0.5 text-xs leading-snug font-medium break-words text-ti-300 sm:text-[13px]">{renderedNotice.detail}</p>
              )}
            </div>
            {renderedNotice.action && (
              <Link
                href={renderedNotice.action.href}
                onClick={() => dismissNotice?.(renderedNotice.id)}
                className="app-island-notice-action inline-flex h-8 shrink-0 items-center gap-1 rounded-full bg-[#dc2626] px-3 text-xs font-semibold !text-white shadow-xs transition-colors hover:bg-[#b91c1c] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#dc2626] sm:h-9 sm:px-3.5 sm:text-sm"
              >
                <span>{renderedNotice.action.label}</span>
                <span aria-hidden="true">→</span>
              </Link>
            )}
            {renderedNotice.tone !== "loading" && (
              <button
                type="button"
                onClick={() => dismissNotice?.(renderedNotice.id)}
                aria-label="ปิดการแจ้งเตือน"
                className="app-island-notice-close flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-full text-ti-400 hover:bg-carbon-700/30 hover:text-ti-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ember-500"
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true">
                  <path d="M18 6 6 18M6 6l12 12" />
                </svg>
              </button>
            )}
            {renderedNotice.durationMs > 0 && hasNotice && (
              <span
                aria-hidden="true"
                className="app-island-notice-progress"
                style={{ animationDuration: `${renderedNotice.durationMs}ms` }}
              />
            )}
          </div>
        ) : (
          /* Normal Bar + Sideways-Expanding Notification Wing */
          <div className="app-island-bar flex min-h-11 items-center p-1">
            {/* Normal Compact Controls (stay visible while the side wing expands & retracts) */}
            <div
              className={
                showSideWing
                  ? "flex shrink-0 items-center gap-1"
                  : "flex min-w-0 flex-1 items-center gap-1"
              }
            >
              {backTarget && (
                <Link
                  href={backTarget.href}
                  aria-label="ย้อนกลับ"
                  title="ย้อนกลับ"
                  onNavigate={(event) => {
                    const navigation = (window as Window & { navigation?: WorkspaceNavigation }).navigation;
                    if (!navigation?.currentEntry) return;
                    const currentUrl = new URL(window.location.href);
                    const previous = previousWorkspaceEntry(navigation.entries(), navigation.currentEntry.index, currentUrl);
                    if (!previous) return;

                    event.preventDefault();
                    const traversal = navigation.traverseTo(previous.key);
                    void Promise.all([traversal.committed, traversal.finished]).catch((error: unknown) => {
                      if (error instanceof DOMException && error.name === "AbortError") return;
                      if (window.location.href === currentUrl.href) router.push(backTarget.href);
                    });
                  }}
                  className="app-island-btn app-island-back flex h-9 w-10 shrink-0 items-center justify-center rounded-full text-ti-100 hover:bg-carbon-700/40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ember-500"
                >
                  <svg
                    width="17"
                    height="17"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <path d="m12 5-7 7 7 7M5 12h14" />
                  </svg>
                </Link>
              )}

              {/* Center Title / Scroll-to-Top (or tap-to-expand on touch when expand button is hidden) */}
              <button
                type="button"
                onClick={() => {
                  const isTouchOnly =
                    typeof window !== "undefined" &&
                    !window.matchMedia("(hover: hover) and (pointer: fine)").matches;
                  if (config?.hideExpandButton && hasExpandable && isTouchOnly) {
                    clearHoverTimers();
                    if (expanded) {
                      expandOriginRef.current = null;
                      collapse?.();
                    } else {
                      expandOriginRef.current = "click";
                      setExpanded?.(true);
                    }
                    return;
                  }
                  scrollToTop();
                }}
                title={
                  config?.hideExpandButton && hasExpandable
                    ? "เลื่อนขึ้นด้านบนสุด (ชี้เมาส์เพื่อขยายเมนู)"
                    : "เลื่อนขึ้นด้านบนสุด"
                }
                className={`min-h-9 min-w-0 cursor-pointer items-center justify-center gap-1.5 rounded-full px-2 text-left text-xs font-semibold text-ti-50 hover:bg-carbon-700/25 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ember-500 ${
                  showSideWing
                    ? "hidden shrink-0 max-w-[11rem] sm:flex md:max-w-[14rem]"
                    : "flex flex-1"
                }`}
              >
                {hasNetworkAlert && (
                  <span
                    aria-label={isOffline ? "ออฟไลน์" : isSyncing ? "กำลังซิงก์" : `รอซิงก์ ${pendingCount} รายการ`}
                    title={isOffline ? "ออฟไลน์" : isSyncing ? "กำลังซิงก์ข้อมูล" : `รอซิงก์ ${pendingCount} รายการ`}
                    className={`size-2 shrink-0 rounded-full ${
                      isOffline
                        ? "bg-[#dc2626]"
                        : isSyncing
                          ? "animate-pulse bg-ember-500"
                          : "bg-amber-500"
                    }`}
                  />
                )}
                <span className="truncate">{title}</span>
                {config?.statusBadge && !showSideWing && <StatusBadgePill badge={config.statusBadge} />}
                {config?.countLabel && (
                  <span className="hidden shrink-0 rounded-full border border-carbon-700/70 bg-carbon-900/60 px-2 py-0.5 font-mono text-[10px] font-medium tabular-nums text-ti-300 sm:inline-flex">
                    {config.countLabel}
                  </span>
                )}
              </button>

              {/* Mirror the back button's space when the title is the only other control. */}
              {backTarget && !hasRichControls && !showSideWing && (
                <span aria-hidden="true" className="w-10 shrink-0" />
              )}

              {/* Expandable Search / Filter Morph Toggle */}
              {showExpandButton && (
                <button
                  ref={expandBtnRef}
                  type="button"
                  aria-expanded={expanded}
                  aria-controls={panelId}
                  aria-label={config?.expandLabel ?? (expanded ? "ย่อตัวกรอง" : "เปิดค้นหาและตัวกรอง")}
                  onClick={() => {
                    clearHoverTimers();
                    if (expanded) {
                      expandOriginRef.current = null;
                      collapse?.();
                    } else {
                      expandOriginRef.current = "click";
                      setExpanded?.(true);
                    }
                  }}
                  className={`app-island-btn relative h-9 shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-full px-2.5 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ember-500 ${
                    showSideWing ? "hidden sm:flex" : "flex"
                  } ${
                    expanded
                      ? "bg-carbon-700/50 text-ti-50"
                      : activeFilters > 0
                        ? "bg-ember-500/15 text-ember-500 hover:bg-ember-500/25"
                        : "text-ti-100 hover:bg-carbon-700/40"
                  }`}
                >
                  {config?.expandIcon === "filter" ? (
                    <svg
                      width="15"
                      height="15"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      aria-hidden="true"
                    >
                      <path d="M3 6h18M7 12h10M10 18h4" />
                    </svg>
                  ) : (
                    <svg
                      width="15"
                      height="15"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      aria-hidden="true"
                    >
                      <circle cx="10.5" cy="10.5" r="6.5" />
                      <path d="m16 16 4 4" />
                    </svg>
                  )}
                  {filterSummary ? (
                    <span className="hidden max-w-28 truncate sm:inline">{filterSummary}</span>
                  ) : null}
                  {activeFilters > 0 && (
                    <span className="flex size-4 items-center justify-center rounded-full bg-ember-500 font-mono text-[10px] font-bold text-white">
                      {activeFilters}
                    </span>
                  )}
                  <svg
                    aria-hidden="true"
                    width="13"
                    height="13"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.2"
                    className="app-island-chevron"
                  >
                    <path d="m6 9 6 6 6-6" />
                  </svg>
                </button>
              )}

              {/* Secondary Action Pill (e.g. "ส่งเมล") */}
              {secondaryAction &&
                (secondaryAction.href ? (
                  <Link
                    href={secondaryAction.href}
                    scroll={secondaryAction.scroll}
                    aria-haspopup={secondaryAction.ariaHaspopup}
                    aria-label={secondaryAction.label}
                    title={secondaryAction.label}
                    className={`app-island-btn h-9 shrink-0 items-center justify-center gap-1.5 rounded-full px-3 text-xs font-semibold transition-colors ${secondaryActionTone} ${
                      showSideWing ? "hidden sm:flex" : "flex"
                    }`}
                  >
                    <PrimaryActionIcon icon={secondaryAction.icon} />
                    <span className="hidden sm:inline">{secondaryAction.label}</span>
                    {secondaryAction.shortLabel && (
                      <span className="sm:hidden">{secondaryAction.shortLabel}</span>
                    )}
                  </Link>
                ) : (
                  <button
                    type="button"
                    onClick={secondaryAction.onClick}
                    aria-haspopup={secondaryAction.ariaHaspopup}
                    aria-label={secondaryAction.label}
                    title={secondaryAction.label}
                    className={`app-island-btn h-9 shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-full px-3 text-xs font-semibold transition-colors ${secondaryActionTone} ${
                      showSideWing ? "hidden sm:flex" : "flex"
                    }`}
                  >
                    <PrimaryActionIcon icon={secondaryAction.icon} />
                    <span className="hidden sm:inline">{secondaryAction.label}</span>
                    {secondaryAction.shortLabel && (
                      <span className="sm:hidden">{secondaryAction.shortLabel}</span>
                    )}
                  </button>
                ))}

              {/* Primary Action Pill (e.g. "+ เพิ่มรุ่น", "+ เปิดแผน") */}
              {primaryAction &&
                (primaryAction.href && primaryAction.download ? (
                  <a
                    href={primaryAction.href}
                    download
                    aria-label={primaryAction.label}
                    title={primaryAction.label}
                    className={`app-primary-action app-island-primary h-9 shrink-0 items-center justify-center gap-1 rounded-full bg-ember-500 px-3.5 text-xs font-semibold text-white hover:bg-ember-400 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ember-500 ${
                      showSideWing ? "hidden sm:flex" : "flex"
                    }`}
                  >
                    <PrimaryActionIcon icon={primaryAction.icon} />
                    <span className="hidden sm:inline">{primaryAction.label}</span>
                    {primaryAction.shortLabel && (
                      <span className="sm:hidden">{primaryAction.shortLabel}</span>
                    )}
                  </a>
                ) : primaryAction.href ? (
                  <Link
                    href={primaryAction.href}
                    scroll={primaryAction.scroll}
                    aria-haspopup={primaryAction.ariaHaspopup}
                    aria-label={primaryAction.label}
                    title={primaryAction.label}
                    className={`app-primary-action app-island-primary h-9 shrink-0 items-center justify-center gap-1 rounded-full bg-ember-500 px-3.5 text-xs font-semibold text-white hover:bg-ember-400 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ember-500 ${
                      showSideWing ? "hidden sm:flex" : "flex"
                    }`}
                  >
                    <PrimaryActionIcon icon={primaryAction.icon} />
                    <span className="hidden sm:inline">{primaryAction.label}</span>
                    {primaryAction.shortLabel && (
                      <span className="sm:hidden">{primaryAction.shortLabel}</span>
                    )}
                  </Link>
                ) : (
                  <button
                    type="button"
                    onClick={primaryAction.onClick}
                    aria-haspopup={primaryAction.ariaHaspopup}
                    aria-label={primaryAction.label}
                    title={primaryAction.label}
                    className={`app-primary-action app-island-primary h-9 shrink-0 cursor-pointer items-center justify-center gap-1 rounded-full bg-ember-500 px-3.5 text-xs font-semibold text-white hover:bg-ember-400 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ember-500 ${
                      showSideWing ? "hidden sm:flex" : "flex"
                    }`}
                  >
                    <PrimaryActionIcon icon={primaryAction.icon} />
                    <span className="hidden sm:inline">{primaryAction.label}</span>
                    {primaryAction.shortLabel && (
                      <span className="sm:hidden">{primaryAction.shortLabel}</span>
                    )}
                  </button>
                ))}
            </div>

            {/* Sideways-Expanding Notification Wing (unfurls from right edge with spring bounce) */}
            <div
              className="app-island-side-wing"
              aria-hidden={!showSideWing}
              inert={!showSideWing}
            >
              <div className="min-w-0 overflow-hidden">
                {renderedNotice && (
                  <div
                    key={`${renderedNotice.id}-${renderedNotice.createdAt}`}
                    role={renderedNotice.tone === "error" || renderedNotice.tone === "warning" ? "alert" : "status"}
                    aria-live={renderedNotice.tone === "error" || renderedNotice.tone === "warning" ? "assertive" : "polite"}
                    className={`app-island-side-notice relative flex items-center gap-2.5 pr-1.5 sm:gap-3 sm:pr-2 ${
                      showSideWing ? "min-h-11 py-1.5 sm:py-2" : "h-9 overflow-hidden py-0"
                    } ${
                      backTarget
                        ? "ml-1.5 border-l border-carbon-700/35 pl-2.5 sm:pl-3.5"
                        : "pl-2 sm:ml-1.5 sm:border-l sm:border-carbon-700/35 sm:pl-3.5"
                    }`}
                  >
                    <NoticeIcon tone={renderedNotice.tone} />
                    <div className="min-w-0 flex-1 py-0.5">
                      <p
                        className={`app-island-notice-title text-sm leading-snug font-bold text-ti-50 sm:text-[15px] ${
                          showSideWing ? "break-words" : "truncate"
                        }`}
                      >
                        {renderedNotice.message}
                      </p>
                      {renderedNotice.detail && (
                        <p
                          className={`app-island-notice-detail mt-0.5 text-xs leading-snug font-medium text-ti-300 sm:text-[13px] ${
                            showSideWing ? "break-words" : "truncate"
                          }`}
                        >
                          {renderedNotice.detail}
                        </p>
                      )}
                    </div>
                    {renderedNotice.action && (
                      <Link
                        href={renderedNotice.action.href}
                        onClick={() => dismissNotice?.(renderedNotice.id)}
                        className="app-island-notice-action inline-flex h-8 shrink-0 items-center gap-1 rounded-full bg-[#dc2626] px-3 text-xs font-semibold !text-white shadow-xs transition-colors hover:bg-[#b91c1c] sm:h-9 sm:px-3.5 sm:text-sm"
                      >
                        <span>{renderedNotice.action.label}</span>
                      </Link>
                    )}
                    {renderedNotice.tone !== "loading" && (
                      <button
                        type="button"
                        onClick={() => dismissNotice?.(renderedNotice.id)}
                        aria-label="ปิดการแจ้งเตือน"
                        className="app-island-notice-close flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-full text-ti-400 hover:bg-carbon-700/30 hover:text-ti-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ember-500"
                      >
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true">
                          <path d="M18 6 6 18M6 6l12 12" />
                        </svg>
                      </button>
                    )}
                    {renderedNotice.durationMs > 0 && hasNotice && (
                      <span
                        aria-hidden="true"
                        className="app-island-notice-progress"
                        style={{ animationDuration: `${renderedNotice.durationMs}ms` }}
                      />
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* Expanded Morphing Overlay Panel */}
        {hasExpandable && !isSoloNotice && (
          <div
            id={panelId}
            className="app-island-expansion"
            aria-hidden={!expanded}
            inert={!expanded}
          >
            <div className={`min-h-0 ${allowOverflow ? "overflow-visible" : "overflow-hidden"}`}>
              <div className="border-t border-carbon-700/50 px-3 pb-3 pt-2.5">
                {config?.expandedContent}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
