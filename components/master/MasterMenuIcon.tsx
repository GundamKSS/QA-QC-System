import "@/components/master/master-menu-motion.css";
import type { ReactNode } from "react";
import { MasterDataIcon, PlansIcon, WarningIcon } from "@/components/dom/Icons";

const drawings: Record<string, ReactNode> = {
  brands: <><path d="M3 4h8l10 10-7 7L3 10z" /><circle cx="7.5" cy="7.5" r="1" /></>,
  "pump-types": <><rect x="3" y="12" width="18" height="8" rx="4" /><path d="M7 20v1m10-1v1" /><path className="pump-head" d="M8 12V8h6v4M7 5h8M7 8h8m2 4V9" /><circle cx="18" cy="6.5" r="2.5" /></>,
  vendors: <><path d="M3 21V9l6 3V8l6 4V3h4l2 18z" /><path className="factory-windows" d="M7 16h1m3 0h1m3 0h1" /></>,
  models: <><rect x="2.5" y="5" width="19" height="14" rx="2" /><path d="M6 9v6m3-6v6m4-6v6m2-6v6m3-6v6" /><path className="menu-scan-line" d="M5 12h14" opacity="0" /></>,
  "fix-methods": <path d="M20.4 4.3 17 7.7l-2.7-2.8 3.3-3.2a6 6 0 0 0-7.7 7.7L3 16.3a2.8 2.8 0 0 0 4 4l6.9-6.9a6 6 0 0 0 6.5-9.1Z" />,
  "aql-table": <><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M3 9h18M3 14h18M10 9v11" /><rect className="menu-sample-cell" x="11" y="10" width="8" height="3" fill="currentColor" stroke="none" opacity="0" /></>,
};

export function MasterMenuIcon({ slug }: { slug: string }) {
  const props = { className: `size-8 sm:size-9 menu-icon--${slug}`, "aria-hidden": true } as const;
  if (slug === "checklist-templates") return <PlansIcon {...props} />;
  if (slug === "defects") return <WarningIcon {...props} />;
  if (!drawings[slug]) return <MasterDataIcon {...props} />;
  return (
    <svg {...props} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
      {drawings[slug]}
    </svg>
  );
}
