"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { ProgramRole, Role } from "@/lib/auth/types";
import { measureDisplayInteraction, useDisplayMode } from "@/lib/display-mode/store";
import { useReducedMotion } from "@/lib/hooks/useBrowserState";
import { useNetworkSync } from "@/lib/inspections/offline-sync";
import { useDynamicIslandState } from "@/components/shell/DynamicIslandProvider";
import {
  getBackTarget,
  isIslandSuppressedRoute,
  masterPageTitle,
  pageTitle,
  shouldShowAppIsland,
} from "@/components/shell/routeMeta";

type Props = {
  roles: Role[];
  programRole?: ProgramRole;
};

/**
 * Global floating Dynamic Island anchored at the top center of the workspace.
 * - Stays parked at y = 0 so page heroes and TopAppBar are never duplicated.
 * - Springs in when scrolling down, morphing its controls to match the active page.
 * - Expands smoothly as a glass overlay without shifting page layout.
 */
export function DynamicIsland({ roles, programRole }: Props) {
  const pathname = usePathname();
  const { config, expanded, setExpanded, collapse } = useDynamicIslandState();
  const { effectiveMode } = useDisplayMode();
  const reducedMotion = useReducedMotion();
  const noMotion = effectiveMode === "lite" || reducedMotion;
  const { status, isOnline, pendingCount } = useNetworkSync();
  const panelId = useId();
  const islandRef = useRef<HTMLDivElement>(null);
  const expandBtnRef = useRef<HTMLButtonElement>(null);

  const [scrollState, setScrollState] = useState<{ pathname: string; visible: boolean }>({
    pathname,
    visible: false,
  });

  const suppressed = Boolean(config?.disabled) || isIslandSuppressedRoute(pathname);
  const enterThreshold = config?.enterThresholdPx ?? 56;
  const exitThreshold = Math.max(0, enterThreshold - 28);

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

  // When expanding, focus the first search input inside the panel if present.
  useEffect(() => {
    if (!expanded) return;
    const timer = window.setTimeout(() => {
      const input = islandRef.current?.querySelector<HTMLInputElement>(
        '.app-island-expansion input[type="search"], .app-island-expansion input[type="text"]',
      );
      input?.focus({ preventScroll: true });
    }, 80);
    return () => window.clearTimeout(timer);
  }, [expanded]);

  const defaultBack = useMemo(() => getBackTarget(pathname), [pathname]);
  const defaultTitle = useMemo(
    () => masterPageTitle(pathname) ?? pageTitle(pathname, roles, programRole),
    [pathname, roles, programRole],
  );

  if (suppressed) return null;

  const backTarget = config?.back === undefined ? defaultBack : config.back;
  const title = config?.title ?? defaultTitle;
  const hasExpandable = Boolean(config?.expandedContent);
  const activeFilters = config?.activeFilterCount ?? 0;
  const filterSummary = config?.filterSummary?.trim() || "";
  const primaryAction = config?.primaryAction;
  const isOffline = !isOnline || status === "offline";
  const isSyncing = status === "syncing";
  const hasNetworkAlert = isOffline || isSyncing || pendingCount > 0;

  const visible =
    Boolean(config?.alwaysVisible) ||
    expanded ||
    (scrollState.pathname === pathname && scrollState.visible);

  const hasRichControls = Boolean(hasExpandable || primaryAction);

  function handleCollapseWithFocus() {
    expandBtnRef.current?.focus({ preventScroll: true });
    collapse?.();
  }

  function scrollToTop() {
    window.scrollTo({ top: 0, behavior: noMotion ? "auto" : "smooth" });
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
        className="inspection-glass-surface app-dynamic-island mx-auto border border-carbon-700/75"
        data-visible={visible ? "true" : "false"}
        data-expanded={expanded && hasExpandable ? "true" : "false"}
        data-rich={hasRichControls ? "true" : "false"}
        data-filtered={activeFilters > 0 ? "true" : "false"}
        onKeyDown={(event) => {
          if (event.key === "Escape" && expanded) {
            event.preventDefault();
            handleCollapseWithFocus();
          }
        }}
      >
        {/* Compact Morphing Bar — uniform 4px (p-1) inset around 36px (h-9) pills gives exact 18px = 22px - 4px concentric curves */}
        <div className="flex min-h-11 items-center gap-1 p-1">
          {backTarget && (
            <Link
              href={backTarget.href}
              aria-label={`กลับไป${backTarget.label}`}
              title={`กลับไป${backTarget.label}`}
              className="app-island-btn flex h-9 min-w-10 shrink-0 items-center justify-center rounded-full px-2.5 text-ti-100 hover:bg-carbon-700/40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ember-500"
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

          {/* Center Title / Scroll-to-Top Trigger */}
          <button
            type="button"
            onClick={scrollToTop}
            title="เลื่อนขึ้นด้านบนสุด"
            className="flex min-h-9 min-w-0 flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-full px-2 text-left text-xs font-semibold text-ti-50 hover:bg-carbon-700/25 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ember-500"
          >
            {hasNetworkAlert && (
              <span
                aria-label={isOffline ? "ออฟไลน์" : isSyncing ? "กำลังซิงก์" : `รอซิงก์ ${pendingCount} รายการ`}
                title={isOffline ? "ออฟไลน์" : isSyncing ? "กำลังซิงก์ข้อมูล" : `รอซิงก์ ${pendingCount} รายการ`}
                className={`size-2 shrink-0 rounded-full ${
                  isOffline
                    ? "bg-[#dc2626]"
                    : isSyncing
                      ? `${noMotion ? "" : "animate-pulse "}bg-ember-500`
                      : "bg-amber-500"
                }`}
              />
            )}
            <span className="truncate">{title}</span>
            {config?.countLabel && (
              <span className="hidden shrink-0 rounded-full border border-carbon-700/70 bg-carbon-900/60 px-2 py-0.5 font-mono text-[10px] font-medium tabular-nums text-ti-300 sm:inline-flex">
                {config.countLabel}
              </span>
            )}
          </button>

          {/* Expandable Search / Filter Morph Toggle */}
          {hasExpandable && (
            <button
              ref={expandBtnRef}
              type="button"
              aria-expanded={expanded}
              aria-controls={panelId}
              aria-label={config?.expandLabel ?? (expanded ? "ย่อตัวกรอง" : "เปิดค้นหาและตัวกรอง")}
              onClick={() => {
                measureDisplayInteraction();
                setExpanded?.((prev) => !prev);
              }}
              className={`app-island-btn relative flex h-9 shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-full px-2.5 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ember-500 ${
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

          {/* Primary Action Pill (e.g. "+ เพิ่มรุ่น", "+ เปิดแผน") */}
          {primaryAction &&
            (primaryAction.href ? (
              <Link
                href={primaryAction.href}
                scroll={primaryAction.scroll}
                aria-haspopup={primaryAction.ariaHaspopup}
                aria-label={primaryAction.label}
                title={primaryAction.label}
                className="app-primary-action app-island-primary flex h-9 shrink-0 items-center justify-center gap-1 rounded-full bg-ember-500 px-3.5 text-xs font-semibold text-white hover:bg-ember-400 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ember-500"
              >
                {primaryAction.icon !== "arrow" && (
                  <span aria-hidden="true" className="text-sm leading-none">
                    +
                  </span>
                )}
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
                className="app-primary-action app-island-primary flex h-9 shrink-0 cursor-pointer items-center justify-center gap-1 rounded-full bg-ember-500 px-3.5 text-xs font-semibold text-white hover:bg-ember-400 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ember-500"
              >
                {primaryAction.icon !== "arrow" && (
                  <span aria-hidden="true" className="text-sm leading-none">
                    +
                  </span>
                )}
                <span className="hidden sm:inline">{primaryAction.label}</span>
                {primaryAction.shortLabel && (
                  <span className="sm:hidden">{primaryAction.shortLabel}</span>
                )}
              </button>
            ))}
        </div>

        {/* Expanded Morphing Overlay Panel */}
        {hasExpandable && (
          <div
            id={panelId}
            className="app-island-expansion"
            aria-hidden={!expanded}
            inert={!expanded}
          >
            <div className="min-h-0 overflow-hidden">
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
