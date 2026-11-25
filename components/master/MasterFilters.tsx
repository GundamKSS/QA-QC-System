"use client";

import Link from "next/link";
import { SearchSelect } from "@/components/ui/SearchSelect";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { AQL_LEVEL_TABS, type MasterAqlLevel, type MasterStatusFilter } from "@/lib/master/table-query";
import { useDynamicIslandActions } from "@/components/shell/DynamicIslandProvider";

type Props = {
  slug: string;
  singular: string;
  q: string;
  status: MasterStatusFilter;
  level?: string;
  variant?: "hero" | "island";
  clearHref?: string;
};

/** Live master-table search & status filters; shared between the hero card and the expanded Dynamic Island. */
export function MasterFilters({
  slug,
  singular,
  q,
  status,
  level,
  variant = "hero",
  clearHref,
}: Props) {
  const router = useRouter();
  const { collapse } = useDynamicIslandActions();
  const isIsland = variant === "island";
  const pickedStatus = status === "all" ? "" : status;
  const [query, setQuery] = useState(q);
  const [prevPropQ, setPrevPropQ] = useState(q);
  if (q !== prevPropQ) {
    setPrevPropQ(q);
    setQuery(q);
  }
  const composing = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const navigate = useCallback(
    (nextQ: string, nextStatus: string, nextLevel = level) => {
      const trimmed = nextQ.trim();
      const params = new URLSearchParams();
      if (trimmed) params.set("q", trimmed);
      if (nextStatus) params.set("status", nextStatus);
      if (nextLevel) params.set("level", nextLevel);
      const text = params.toString();
      router.replace(text ? `/master/${slug}?${text}` : `/master/${slug}`, { scroll: false });
    },
    [level, router, slug],
  );

  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);

  const scheduleQuery = (nextQ: string) => {
    setQuery(nextQ);
    if (composing.current) return;
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => navigate(nextQ, pickedStatus), 250);
  };

  const handleStatusChange = (nextStatus: string) => {
    if (timer.current) {
      clearTimeout(timer.current);
      timer.current = null;
    }
    navigate(query, nextStatus);
  };

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    if (timer.current) {
      clearTimeout(timer.current);
      timer.current = null;
    }
    navigate(query, pickedStatus);
    if (isIsland) collapse();
  };

  return (
    <form
      method="get"
      action={`/master/${slug}`}
      className={
        isIsland
          ? "grid gap-2.5 sm:grid-cols-[minmax(0,1fr)_140px] items-center"
          : `master-filters${slug === "aql-table" ? " master-filters--aql" : ""}`
      }
      role="search"
      aria-label={`ค้นหา${singular}`}
      onCompositionStart={() => {
        composing.current = true;
      }}
      onCompositionEnd={(event) => {
        composing.current = false;
        const target = event.target;
        if (target instanceof HTMLInputElement && target.name === "q") {
          scheduleQuery(target.value);
        }
      }}
      onSubmit={handleSubmit}
    >
      {slug === "aql-table" && (
        <div
          role="tablist"
          aria-label="ระดับการสุ่มตรวจ AQL"
          className={`master-aql-tabs inline-flex rounded-full bg-carbon-950/90 p-1 border border-carbon-700/70 gap-1 ${
            isIsland ? "sm:col-span-2 justify-self-start" : ""
          }`}
        >
          {AQL_LEVEL_TABS.map((tab, index) => {
            const active = (level ?? "NORMAL") === tab.value;
            const select = (value: MasterAqlLevel) => {
              if (timer.current) {
                clearTimeout(timer.current);
                timer.current = null;
              }
              navigate(query, pickedStatus, value);
            };
            return (
              <button
                key={tab.value}
                type="button"
                role="tab"
                aria-selected={active}
                aria-controls="aql-level-panel"
                tabIndex={active ? 0 : -1}
                onClick={() => select(tab.value)}
                onKeyDown={(event) => {
                  let next = index;
                  if (event.key === "ArrowRight") next = (index + 1) % AQL_LEVEL_TABS.length;
                  else if (event.key === "ArrowLeft") next = (index + AQL_LEVEL_TABS.length - 1) % AQL_LEVEL_TABS.length;
                  else if (event.key === "Home") next = 0;
                  else if (event.key === "End") next = AQL_LEVEL_TABS.length - 1;
                  else return;
                  event.preventDefault();
                  const buttons = event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('[role="tab"]');
                  buttons?.[next]?.focus();
                  select(AQL_LEVEL_TABS[next].value);
                }}
                className={`h-9 whitespace-nowrap rounded-full px-4 text-sm font-medium transition-colors cursor-pointer ${
                  active
                    ? "bg-carbon-800 text-ti-50 shadow-sm ring-1 ring-carbon-700/60"
                    : "text-ti-400 hover:text-ti-100"
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>
      )}
      {level && <input type="hidden" name="level" value={level} />}
      <label className={isIsland ? "block min-w-0" : "master-filter-label master-search-field"}>
        <span className={isIsland ? "sr-only" : undefined}>ค้นหา{singular}</span>
        <span className="master-input-wrap block">
          <svg
            className="master-search-icon"
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.7"
            aria-hidden="true"
          >
            <circle cx="10.5" cy="10.5" r="6.5" />
            <path d="m16 16 4 4" />
          </svg>
          <input
            name="q"
            type="search"
            value={query}
            onChange={(event) => scheduleQuery(event.target.value)}
            maxLength={100}
            placeholder={isIsland ? `ค้นหา${singular}…` : "ค้นหาจากรหัสหรือชื่อ…"}
            className="master-input"
          />
        </span>
      </label>
      <label className={isIsland ? "block min-w-0" : "master-filter-label"}>
        <span className={isIsland ? "sr-only" : undefined}>สถานะ</span>
        <SearchSelect
          name="status"
          value={pickedStatus}
          onChange={handleStatusChange}
          className="master-select"
          options={[
            { value: "", label: "ทั้งหมด" },
            { value: "active", label: "ใช้งาน" },
            { value: "inactive", label: "ปิดใช้งาน" },
          ]}
        />
      </label>
      {isIsland && clearHref && (
        <div className="flex items-center justify-end sm:col-span-2">
          <Link
            href={clearHref}
            onClick={() => collapse()}
            className="text-xs font-medium text-ember-500 hover:underline"
          >
            ล้างตัวกรองทั้งหมด
          </Link>
        </div>
      )}
    </form>
  );
}
