import { useId, type ReactNode } from "react";
import type { COMPRESSOR_CHECK_ANIMATION_TYPES } from "@/lib/inspections/types";

type IllustrationProps = { strokeAccent: string };

const airColor = "var(--step-check-air, #36837a)";

function Drawing({ children }: { children: (metal: string) => ReactNode }) {
  const gradientId = useId();
  return <g fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="step-check-drawing text-ti-500">
    <defs>
      <linearGradient id={gradientId} x2="0" y2="1">
        <stop stopColor="currentColor" stopOpacity=".18" />
        <stop offset=".43" stopColor="currentColor" stopOpacity=".06" />
        <stop offset=".47" stopColor="currentColor" stopOpacity=".04" />
        <stop offset="1" stopColor="currentColor" stopOpacity=".2" />
      </linearGradient>
    </defs>
    {children(`url(#${gradientId})`)}
  </g>;
}

function FocusPoint({ x, y, radius, color, order = 1 }: {
  x: number;
  y: number;
  radius: number;
  color: string;
  order?: 1 | 2 | 3;
}) {
  return <g className="step-check-focus" data-order={order} stroke={color}>
    <circle cx={x} cy={y} r={radius} fill={color} fillOpacity=".1" strokeWidth="1.5" className="step-check-outline" />
    <circle cx={x} cy={y} r={radius + 4} className="step-check-halo" strokeWidth="1" strokeDasharray="3 4" />
    <circle cx={x} cy={y} r={radius + 1} className="step-check-radar" strokeWidth="1.4" />
  </g>;
}

function Gauge({ x, color, label, order, metal }: { x: number; color: string; label: string; order: 1 | 2; metal: string }) {
  return <g transform={`translate(${x} 42)`}>
    <FocusPoint x={0} y={0} radius={24} color={color} order={order} />
    <circle r="20" fill={metal} />
    <path d="M-14 5a15 15 0 1 1 28 0" strokeWidth="1.1" strokeOpacity=".65" />
    <path d="M-14 5a15 15 0 0 1 25-16" pathLength="1" stroke={color} strokeWidth="2.2" className="step-check-meter" data-order={order} />
    <path d="M-12 0h2m2-8 1 1m7-5v2m8 2-1 1m5 7h-2" strokeWidth="1.2" />
    <g transform="translate(0 5)">
      <g className="step-check-gauge" stroke={color} data-order={order}>
        <path d={order === 1 ? "M0 0 8-11" : "M0 0 2-12"} />
      </g>
      <circle r="2.2" fill={color} stroke="none" />
    </g>
    <text y="45" fill={color} stroke="none" textAnchor="middle" fontSize="10" fontWeight="600">{label}</text>
  </g>;
}

function DualPressureGauges({ strokeAccent }: IllustrationProps) {
  return <Drawing>{(metal) => <>
    <path d="M83 63v9h94v-9m-47 9v8" />
    <path className="step-check-meter" data-order="2" d="M94 72h72" pathLength="1" stroke={airColor} strokeWidth="1.4" />
    <rect x="118" y="78" width="24" height="7" rx="3" fill={metal} />
    <Gauge x={83} color={strokeAccent} label="แรงดันถัง" order={1} metal={metal} />
    <Gauge x={177} color={airColor} label="แรงดันจ่าย" order={2} metal={metal} />
  </>}</Drawing>;
}

function TankDrain({ strokeAccent }: IllustrationProps) {
  return <Drawing>{(metal) => <>
    <path d="M83 34v-9h34v9m6 0V19h41v15" />
    <rect x="52" y="34" width="156" height="35" rx="17.5" fill={metal} />
    <path d="M76 69v8h-7m115-8v8h7 M84 39v25m92-25v25M90 42h80" strokeOpacity=".6" />
    <path d="M130 69v6" />
    <FocusPoint x={130} y={76} radius={12} color={strokeAccent} />
    <path d="M122 74h16l-3 6h-10Z" fill={strokeAccent} fillOpacity=".24" stroke={strokeAccent} />
    <path d="M147 75h19l12-10h19" stroke={strokeAccent} strokeWidth="1.5" className="step-check-trace" pathLength="1" />
    <ellipse className="step-check-ripple" cx="130" cy="96" rx="15" ry="2.5" stroke={airColor} strokeWidth="1.2" />
    <path className="step-check-water" d="M130 83c-2 3-4 5-4 7a4 4 0 0 0 8 0c0-2-2-4-4-7Z" fill={airColor} fillOpacity=".28" stroke={airColor} strokeWidth="1.5" />
  </>}</Drawing>;
}

function SafetyValve({ strokeAccent }: IllustrationProps) {
  return <Drawing>{(metal) => <>
    <path d="M68 82q12-7 26-7h72q14 0 26 7" fill={metal} />
    <FocusPoint x={130} y={57} radius={23} color={strokeAccent} />
    <FocusPoint x={130} y={23} radius={16} color={airColor} order={2} />
    <path d="M109 51l10-10h22l10 10v11l-10 10h-22l-10-10Z" fill={metal} />
    <path d="M119 42v29m22-29v29m-20-22h18m-18 6h18m-18 6h18M124 72v4m12-4v4" strokeWidth="1.3" />
    <path d="M130 41v-8" />
    <circle cx="130" cy="23" r="10" fill={airColor} fillOpacity=".1" stroke={airColor} />
    <path d="M156 58h23l10-9h14" stroke={strokeAccent} strokeWidth="1.5" className="step-check-trace" pathLength="1" />
    <path d="M142 23h19l10-7h16" stroke={airColor} strokeWidth="1.5" className="step-check-trace" pathLength="1" data-order="2" />
  </>}</Drawing>;
}

function IntakeFilter({ strokeAccent }: IllustrationProps) {
  return <Drawing>{(metal) => <>
    <path d="M151 46h14v-9h30v35h-30v-9h-14" fill={metal} />
    <path d="M76 41q8-10 25-10h35q15 0 15 15v17q0 14-15 14h-35q-17 0-25-10Z" fill={metal} />
    <path d="M99 38h40v32H99z" fill={strokeAccent} fillOpacity=".12" stroke={strokeAccent} className="step-check-filter-element" />
    <ellipse cx="81" cy="54" rx="6" ry="13" stroke={airColor} />
    <path d="M103 42l5 7-5 7 5 7-5 4m9-25 5 7-5 7 5 7-5 4m9-25 5 7-5 7 5 7-5 4m9-25 5 7-5 7 5 7-5 4" stroke={strokeAccent} strokeWidth="1.5" />
    <path className="step-check-airflow" d="M44 49h28m-28 11h28m28-6h41" stroke={airColor} strokeDasharray="4 4" />
    <path d="m66 45 6 4-6 4m0 3 6 4-6 4m70-14 6 4-6 4" stroke={airColor} strokeWidth="1.5" />
  </>}</Drawing>;
}

function WheelsAndHandle({ strokeAccent }: IllustrationProps) {
  return <Drawing>{(metal) => <>
    <path d="M59 58V28q0-8 8-8h26q8 0 8 8v18M104 46V30h39v16" />
    <path d="M68 46h109a17 17 0 0 1 0 34H68a17 17 0 0 1 0-34Z" fill={metal} />
    <path d="M108 37h30m-30 4h30M76 52h91" strokeWidth="1.3" strokeOpacity=".7" />
    <path d="M86 80v9H73m93-11 8 8m-70 6h47" strokeOpacity=".7" />
    <circle cx="174" cy="82" r="9" fill={metal} />
    <circle cx="174" cy="82" r="2.5" />
    <FocusPoint x={76} y={24} radius={15} color={strokeAccent} />
    <FocusPoint x={83} y={85} radius={9} color={airColor} order={2} />
    <FocusPoint x={174} y={82} radius={13} color={strokeAccent} order={3} />
  </>}</Drawing>;
}

function SoundVibration({ strokeAccent }: IllustrationProps) {
  return <Drawing>{(metal) => <>
    <g className="step-check-body-vibration">
      <rect x="64" y="57" width="131" height="25" rx="12.5" fill={metal} />
      <path d="M93 57V43h15v-8h38v22M88 82v7m85-7v7m-97 2h31m51 0h27" fill={metal} />
      <path d="M101 35h52m-47-6h42m-37-6h33m-41 27h35M72 63h114" strokeOpacity=".75" />
    </g>
    <g stroke={airColor} strokeWidth="1.8">
      <path className="step-check-sound" d="M159 34q10 9 0 18" />
      <path className="step-check-sound" data-order="2" d="M168 29q16 14 0 28" />
      <path className="step-check-sound" data-order="3" d="M177 24q22 19 0 38" />
    </g>
    <g className="step-check-vibration" stroke={strokeAccent} strokeWidth="1.6">
      <path d="M70 85h8m-6 10 6-4m107-6h8m-8 6 6 4M116 88l4-4 5 8 5-8 4 4" />
    </g>
  </>}</Drawing>;
}

export const compressorCheckIllustrations = {
  DUAL_PRESSURE_GAUGES: DualPressureGauges,
  TANK_DRAIN: TankDrain,
  SAFETY_VALVE: SafetyValve,
  INTAKE_FILTER: IntakeFilter,
  WHEELS_AND_HANDLE: WheelsAndHandle,
  SOUND_VIBRATION: SoundVibration,
} satisfies Record<(typeof COMPRESSOR_CHECK_ANIMATION_TYPES)[number], (props: IllustrationProps) => ReactNode>;
