"use client";

import { useEffect, useId, useReducer, useRef, type CSSProperties } from "react";
import { compressorCheckIllustrations } from "@/components/inspections/CompressorCheckIllustrations";
import { useDisplayMode } from "@/lib/display-mode/store";
import { inferItemAnimationType } from "@/lib/inspections/rules";
import type { AnimationType, InspectionItem } from "@/lib/inspections/types";

import "./step-animation.css";

type Props = {
  item: InspectionItem;
  status?: "NORMAL" | "FAIL" | "NA" | null;
  totalSteps?: number;
  onPlaybackComplete?: () => void;
};

/** Lite and reduced-motion modes keep the same inspection points in a static diagram. */
export function StepMinimalAnimation({ item, status, onPlaybackComplete }: Props) {
  return <StepAnimationPreview type={inferItemAnimationType(item)} status={status} onPlaybackComplete={onPlaybackComplete} />;
}

export function StepAnimationPreview({ type, status, compact = false, onPlaybackComplete }: {
  type: AnimationType;
  status?: Props["status"];
  compact?: boolean;
  onPlaybackComplete?: () => void;
}) {
  const { effectiveMode, reducedMotion } = useDisplayMode();
  const [playback, replay] = useReducer((count: number) => count + 1, 0);
  const stageRef = useRef<HTMLDivElement>(null);
  const animate = effectiveMode !== "lite" && !reducedMotion;

  useEffect(() => {
    const stage = stageRef.current;
    if (!animate || !onPlaybackComplete || !stage?.getAnimations) return;

    const animations = stage.getAnimations({ subtree: true }).filter((animation) =>
      Number.isFinite(animation.effect?.getComputedTiming().endTime),
    );
    if (!animations.length) return;

    let active = true;
    void Promise.all(animations.map((animation) => animation.finished)).then(() => {
      if (active) onPlaybackComplete();
    }, () => {
      // Replaying or changing display mode can cancel the previous playback.
    });

    return () => { active = false; };
  }, [animate, onPlaybackComplete, playback, type]);

  const tone = status === "NORMAL"
    ? "bg-pass/8"
    : status === "FAIL"
    ? "bg-fail/8"
    : status === "NA"
    ? "bg-amber-500/8"
    : "bg-carbon-900/40";
  const accent = status === "NORMAL" ? "#79e2b1" : status === "FAIL" ? "#ff9d8e" : "#ffcb78";

  return (
    <div className={`rounded-xl border border-carbon-700/70 overflow-hidden ${tone}`}>
      <div ref={onPlaybackComplete ? stageRef : undefined} className={`step-check-stage grid place-items-center px-2 ${compact ? "h-32" : "h-36 sm:h-44"}`}>
        <StepAnimationArt key={`${type}-${playback}`} type={type} animate={animate} accent={accent} featured />
      </div>
      {animate && <div className="flex justify-end border-t border-carbon-700/60 px-2">
        <button type="button" onClick={replay} className="inline-flex min-h-10 items-center gap-1.5 rounded-control px-2 text-xs font-semibold text-ti-200 hover:text-ember-400">
          <span aria-hidden="true">↻</span> เล่นซ้ำ
        </button>
      </div>}
    </div>
  );
}

export function StepAnimationArt({ type, animate = false, accent = "#b7750c", featured = false }: {
  type: AnimationType;
  animate?: boolean;
  accent?: string;
  featured?: boolean;
}) {
  const Illustration = illustrations[type];
  const surfaceId = useId();
  const legacy = !Object.hasOwn(compressorCheckIllustrations, type);
  return (
    <svg aria-hidden="true" viewBox={featured ? "20 0 220 100" : "0 0 260 100"} className="step-animation h-full w-full"
      data-motion={animate} data-featured={featured} style={legacy ? { "--step-legacy-surface": `url(#${surfaceId})` } as CSSProperties : undefined}>
      {legacy && (
        <defs>
          <linearGradient id={surfaceId} x2="0%" y2="100%">
            <stop stopColor="var(--step-legacy-line)" stopOpacity=".18" />
            <stop offset=".42" stopColor="var(--step-legacy-line)" stopOpacity=".045" />
            <stop offset="1" stopColor="var(--step-legacy-line)" stopOpacity=".13" />
          </linearGradient>
        </defs>
      )}
      <path d={featured ? "M26 24V12H38 M234 24V12H222 M26 76V88H38 M234 76V88H222" : "M14 24V12H28 M246 24V12H232 M14 76V88H28 M246 76V88H232"}
        fill="none" stroke="currentColor" className="step-viewfinder text-ti-600" strokeWidth="1.5" strokeLinecap="round" />
      <Illustration strokeAccent={accent} />
    </svg>
  );
}

function ScanPumpVector({ strokeAccent }: { strokeAccent: string }) {
  return (
    <g>
      {/* Air Compressor Tank & Pump Outline */}
      <rect
        x="62"
        y="46"
        width="136"
        height="32"
        rx="16"
        fill="var(--step-legacy-surface)"
        stroke="var(--step-legacy-line)"
        strokeWidth="2"
      />
      {/* Pump Head & Motor on top */}
      <rect x="82" y="22" width="32" height="24" rx="4" fill="var(--step-legacy-surface)" stroke="var(--step-legacy-line)" strokeWidth="1.8" />
      <rect x="142" y="26" width="38" height="20" rx="5" fill="var(--step-legacy-surface)" stroke="var(--step-legacy-line)" strokeWidth="1.8" />
      <path d="M89 28h18m-18 5h18m42-1h24m-24 5h24" stroke="var(--step-legacy-detail)" strokeWidth="1.2" strokeLinecap="round" />
      {/* Wheels / Legs */}
      <circle cx="88" cy="84" r="6" fill="none" stroke="var(--step-legacy-line)" strokeWidth="1.8" />
      <circle cx="172" cy="84" r="6" fill="none" stroke="var(--step-legacy-line)" strokeWidth="1.8" />
      {/* QR / Serial Tag on Tank */}
      <rect
        x="114"
        y="54"
        width="32"
        height="16"
        rx="2"
        fill="none"
        stroke={strokeAccent}
        strokeWidth="1.6"
      />
      <line x1="119" y1="58" x2="119" y2="66" stroke={strokeAccent} strokeWidth="1.5" />
      <line x1="124" y1="58" x2="124" y2="66" stroke={strokeAccent} strokeWidth="2" />
      <line x1="130" y1="58" x2="130" y2="66" stroke={strokeAccent} strokeWidth="1.2" />
      <line x1="135" y1="58" x2="135" y2="66" stroke={strokeAccent} strokeWidth="2" />
      <line x1="141" y1="58" x2="141" y2="66" stroke={strokeAccent} strokeWidth="1.5" />
      <path className="step-scan-target" d="M118 51h-8v6m32-6h8v6m0 10v6h-8m-24 0h-8v-6"
        fill="none" stroke={strokeAccent} strokeWidth="1.4" strokeLinecap="round" />

      {/* Sweeping Laser Scan Line */}
      <g className="anim-scan-beam">
        <line
          x1="46"
          y1="50"
          x2="214"
          y2="50"
          stroke={strokeAccent}
          strokeWidth="2.2"
          strokeLinecap="round"
        />
        <rect
          x="52"
          y="44"
          width="156"
          height="12"
          fill={strokeAccent}
          fillOpacity="0.12"
        />
      </g>
    </g>
  );
}

function PistonHeadVector({ strokeAccent }: { strokeAccent: string }) {
  return (
    <g>
      {/* Left & Right Cylinder Barrels */}
      <rect x="78" y="20" width="40" height="58" rx="4" fill="var(--step-legacy-surface)" stroke="var(--step-legacy-line)" strokeWidth="1.8" />
      <rect x="142" y="20" width="40" height="58" rx="4" fill="var(--step-legacy-surface)" stroke="var(--step-legacy-line)" strokeWidth="1.8" />
      {/* Cooling Fins */}
      <line x1="74" y1="30" x2="122" y2="30" stroke="var(--step-legacy-detail)" strokeWidth="1.5" />
      <line x1="74" y1="38" x2="122" y2="38" stroke="var(--step-legacy-detail)" strokeWidth="1.5" />
      <line x1="138" y1="30" x2="186" y2="30" stroke="var(--step-legacy-detail)" strokeWidth="1.5" />
      <line x1="138" y1="38" x2="186" y2="38" stroke="var(--step-legacy-detail)" strokeWidth="1.5" />

      {/* Animated Piston A */}
      <g className="anim-piston-a">
        <rect x="84" y="36" width="28" height="16" rx="2" fill={strokeAccent} fillOpacity="0.25" stroke={strokeAccent} strokeWidth="1.8" />
        <line x1="98" y1="52" x2="98" y2="76" stroke={strokeAccent} strokeWidth="2.2" />
      </g>

      {/* Animated Piston B */}
      <g className="anim-piston-b">
        <rect x="148" y="36" width="28" height="16" rx="2" fill={strokeAccent} fillOpacity="0.25" stroke={strokeAccent} strokeWidth="1.8" />
        <line x1="162" y1="52" x2="162" y2="76" stroke={strokeAccent} strokeWidth="2.2" />
      </g>

      {/* Base Crankcase Line */}
      <line x1="64" y1="78" x2="196" y2="78" stroke="var(--step-legacy-line)" strokeWidth="2.2" strokeLinecap="round" />
    </g>
  );
}

function MotorBeltVector({ strokeAccent }: { strokeAccent: string }) {
  return (
    <g>
      {/* Large Pump Flywheel (Left) */}
      <circle cx="88" cy="50" r="28" fill="var(--step-legacy-surface)" stroke="var(--step-legacy-line)" strokeWidth="2" />
      <g className="anim-spin">
        <circle cx="88" cy="50" r="8" fill="none" stroke={strokeAccent} strokeWidth="1.8" />
        <line x1="88" y1="22" x2="88" y2="78" stroke="var(--step-legacy-line)" strokeWidth="1.6" />
        <line x1="60" y1="50" x2="116" y2="50" stroke="var(--step-legacy-line)" strokeWidth="1.6" />
      </g>

      {/* Small Motor Pulley (Right) */}
      <circle cx="178" cy="56" r="16" fill="var(--step-legacy-surface)" stroke="var(--step-legacy-line)" strokeWidth="2" />
      <g className="anim-spin anim-spin-fast">
        <circle cx="178" cy="56" r="5" fill="none" stroke={strokeAccent} strokeWidth="1.8" />
        <line x1="178" y1="40" x2="178" y2="72" stroke="var(--step-legacy-line)" strokeWidth="1.5" />
        <line x1="162" y1="56" x2="194" y2="56" stroke="var(--step-legacy-line)" strokeWidth="1.5" />
      </g>

      {/* Animated V-Belt Connecting Pulleys */}
      <path
        d="M88 22 L178 40 A16 16 0 0 1 178 72 L88 78 A28 28 0 0 1 88 22 Z"
        fill="none"
        stroke={strokeAccent}
        strokeWidth="2.2"
        strokeDasharray="6 6"
        className="anim-belt"
      />
    </g>
  );
}

function PressureGaugeVector({ strokeAccent }: { strokeAccent: string }) {
  return (
    <g>
      {/* Gauge Outer Dial */}
      <circle cx="130" cy="54" r="36" fill="var(--step-legacy-surface)" stroke="var(--step-legacy-line)" strokeWidth="2" />
      {/* Scale Arc */}
      <path
        d="M104 68 A28 28 0 1 1 156 68"
        fill="none"
        stroke="var(--step-legacy-detail)"
        strokeWidth="3"
        strokeDasharray="4 4"
      />
      {/* Active Pressure Zone Arc */}
      <path
        d="M130 26 A28 28 0 0 1 156 68"
        pathLength={1}
        className="step-check-meter"
        fill="none"
        stroke={strokeAccent}
        strokeWidth="3"
        strokeLinecap="round"
      />
      {/* Animated Gauge Needle */}
      <g className="anim-needle">
        <line
          x1="130"
          y1="64"
          x2="130"
          y2="30"
          stroke={strokeAccent}
          strokeWidth="2.4"
          strokeLinecap="round"
        />
      </g>
      <circle cx="130" cy="64" r="4.5" fill={strokeAccent} />
      <text x="130" y="80" textAnchor="middle" fill="var(--step-legacy-line)" fontSize="9" fontFamily="monospace">
        BAR / PSI
      </text>
    </g>
  );
}

function AirTankVector({ strokeAccent }: { strokeAccent: string }) {
  return (
    <g>
      {/* Tank Body */}
      <rect x="56" y="30" width="148" height="42" rx="21" fill="var(--step-legacy-surface)" stroke="var(--step-legacy-line)" strokeWidth="2" />
      {/* Weld Seam Lines */}
      <line x1="86" y1="30" x2="86" y2="72" stroke="var(--step-legacy-detail)" strokeWidth="1.5" strokeDasharray="3 3" />
      <line x1="174" y1="30" x2="174" y2="72" stroke="var(--step-legacy-detail)" strokeWidth="1.5" strokeDasharray="3 3" />

      {/* Sight Glass / Inspection Point in Center */}
      <circle cx="130" cy="51" r="13" fill="none" stroke={strokeAccent} strokeWidth="2" />
      <circle
        cx="130"
        cy="51"
        r="13"
        fill="none"
        stroke={strokeAccent}
        strokeWidth="1.5"
        className="anim-pulse-ring"
      />
      {/* Oil Level Wave inside Sight Glass */}
      <path
        d="M119 52 Q125 48 130 52 T141 52"
        fill="none"
        stroke={strokeAccent}
        strokeWidth="2"
      />
    </g>
  );
}

function ValveLeakVector({ strokeAccent }: { strokeAccent: string }) {
  return (
    <g>
      {/* Pipe & Check Valve Manifold */}
      <path
        d="M64 52 H112 M148 52 H196 M130 24 V36"
        fill="none"
        stroke="var(--step-legacy-line)"
        strokeWidth="5"
        strokeLinecap="round"
      />
      {/* Valve Hex Body */}
      <rect
        x="112"
        y="36"
        width="36"
        height="32"
        rx="6"
        fill="none"
        stroke={strokeAccent}
        strokeWidth="2"
      />
      {/* Leak Detection Pulse Rings */}
      <circle
        cx="130"
        cy="52"
        r="18"
        fill="none"
        stroke={strokeAccent}
        strokeWidth="1.5"
        className="anim-pulse-ring"
      />
      <circle cx="130" cy="52" r="5" fill={strokeAccent} />
    </g>
  );
}

function GeneralCheckVector({ strokeAccent }: { strokeAccent: string }) {
  return (
    <g>
      <rect x="98" y="18" width="64" height="66" rx="6" fill="var(--step-legacy-surface)" stroke="var(--step-legacy-line)" strokeWidth="2" />
      <line x1="112" y1="36" x2="148" y2="36" stroke="var(--step-legacy-detail)" strokeWidth="2" strokeLinecap="round" />
      <line x1="112" y1="48" x2="148" y2="48" stroke="var(--step-legacy-detail)" strokeWidth="2" strokeLinecap="round" />
      <path
        d="M116 64 L126 72 L146 56"
        className="step-general-checkmark"
        fill="none"
        stroke={strokeAccent}
        strokeWidth="2.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </g>
  );
}

function SerialPlateVector({ strokeAccent }: { strokeAccent: string }) {
  return (
    <g fill="none" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M67 48h126a16 16 0 0 1 0 32H67a16 16 0 0 1 0-32Z M77 48V27h34v21 M150 48V34h32v14 M77 80v6 M183 80v6" fill="var(--step-legacy-surface)" stroke="var(--step-legacy-line)" />
      <rect x="152" y="55" width="29" height="15" rx="2" stroke={strokeAccent} />
      <path d="M158 60v6m4-6v6m4-6v6m4-6v6m5-6v6" stroke={strokeAccent} />
      <path className="step-serial-locator" d="M153 51h-6v6m33-6h6v6m0 11v6h-6m-27 0h-6v-6" stroke={strokeAccent} />
    </g>
  );
}

function OilLevelVector({ strokeAccent }: { strokeAccent: string }) {
  return (
    <g strokeWidth="2" strokeLinecap="round">
      <rect x="94" y="14" width="50" height="72" rx="15" fill="var(--step-legacy-surface)" stroke="var(--step-legacy-line)" />
      <path className="step-oil-fill" d="M100 48q10-4 19 0t19 0v23q0 9-9 9h-20q-9 0-9-9z" fill={strokeAccent} />
      <path d="M144 36h14m-14 28h14" stroke={strokeAccent} className="step-oil-markers" />
      <g fill="var(--step-legacy-line)" className="text-[10px]" stroke="none">
        <text x="164" y="39">MAX</text>
        <text x="164" y="67">MIN</text>
      </g>
    </g>
  );
}

function PressureCycleVector({ strokeAccent }: { strokeAccent: string }) {
  return (
    <g fill="none" strokeWidth="2" strokeLinecap="round">
      <path d="M96 73a35 35 0 1 1 68 0" fill="var(--step-legacy-surface)" stroke="var(--step-legacy-line)" />
      <path d="M110 77h40" stroke="var(--step-legacy-line)" />
      <path d="M106 51l5 4m19-21v7m23 10l-5 4" stroke={strokeAccent} />
      <g className="step-pressure-cycle-needle" stroke={strokeAccent}>
        <path d="M130 68l20-14" />
        <circle cx="130" cy="68" r="3" fill={strokeAccent} />
      </g>
      <g fill="var(--step-legacy-line)" className="text-[10px]" stroke="none">
        <text x="62" y="56">Start</text>
        <text x="172" y="56">Stop</text>
      </g>
    </g>
  );
}

function FittingBubblesVector({ strokeAccent }: { strokeAccent: string }) {
  return (
    <g fill="none" strokeWidth="2" strokeLinejoin="round">
      <path d="M64 57h46v19H64m86-19h46m-46 19h46 M110 58l9-8h22l9 8v17l-9 8h-22l-9-8z M120 51v31m20-31v31" stroke="var(--step-legacy-line)" />
      <path d="M141 50l-5-7" stroke={strokeAccent} />
      <g stroke={strokeAccent}>
        <circle className="step-leak-bubbles" cx="135" cy="38" r="4" />
        <circle className="step-leak-bubbles" data-order="2" cx="147" cy="30" r="5" />
        <circle className="step-leak-bubbles" data-order="3" cx="135" cy="21" r="3" />
      </g>
    </g>
  );
}

function TankWeldVector({ strokeAccent }: { strokeAccent: string }) {
  return (
    <g fill="none" strokeWidth="2" strokeLinecap="round">
      <rect x="51" y="33" width="158" height="42" rx="21" fill="var(--step-legacy-surface)" stroke="var(--step-legacy-line)" />
      <path d="M78 75v9m104-9v9 M89 33q-13 21 0 42 M171 33q13 21 0 42" stroke="var(--step-legacy-line)" />
      <path className="step-weld-trace" d="M89 33q-13 21 0 42 M171 33q13 21 0 42" stroke={strokeAccent} strokeWidth="3" />
    </g>
  );
}

const illustrations = {
  SCAN_PUMP: ScanPumpVector,
  PISTON_HEAD: PistonHeadVector,
  MOTOR_BELT: MotorBeltVector,
  PRESSURE_GAUGE: PressureGaugeVector,
  AIR_TANK: AirTankVector,
  VALVE_LEAK: ValveLeakVector,
  GENERAL_CHECK: GeneralCheckVector,
  SERIAL_PLATE: SerialPlateVector,
  OIL_LEVEL: OilLevelVector,
  PRESSURE_CYCLE: PressureCycleVector,
  FITTING_BUBBLES: FittingBubblesVector,
  TANK_WELD: TankWeldVector,
  ...compressorCheckIllustrations,
};
