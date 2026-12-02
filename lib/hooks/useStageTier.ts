"use client";

import { useSyncExternalStore } from "react";
import { hasLowResourceSignal, resolveStageTierDecision } from "@/lib/display-mode/rules";
import { useDisplayMode } from "@/lib/display-mode/store";

export type StageTier = "3d" | "static";

let webgl2Support: boolean | undefined;

/**
 * Probe WebGL2 support lazily — ONLY called on auth pages that actually need a 3D scene
 * and ONLY when display mode & resource guards permit 3D (docs/22 §3, §5).
 */
function probeWebGL2(): boolean {
  if (webgl2Support !== undefined) return webgl2Support;
  try {
    const gl = document.createElement("canvas").getContext("webgl2");
    if (!gl) {
      webgl2Support = false;
      return false;
    }
    gl.getExtension("WEBGL_lose_context")?.loseContext();
    webgl2Support = true;
    return true;
  } catch {
    webgl2Support = false;
    return false;
  }
}

/**
 * Whether this device gets the WebGL stage on auth screens (docs/07 §8, docs/22 §1/§3/§4).
 * - `null` during SSR and hydration so the first structure always matches.
 * - `lite` effective mode, `prefers-reduced-motion`, `saveData`, RAM ≤ 2 GB, `?stage=static`,
 *   or missing WebGL2 -> `"static"` (skips loading the Three.js/R3F chunk entirely).
 */
export function useStageTier(): StageTier | null {
  const { hydrated, effectiveMode, signals } = useDisplayMode();
  if (!hydrated) return null;

  const forceStatic = new URLSearchParams(window.location.search).get("stage") === "static";
  if (forceStatic || effectiveMode === "lite" || signals.reducedMotion || hasLowResourceSignal(signals)) {
    return "static";
  }

  return resolveStageTierDecision({
    effectiveMode,
    signals,
    hasWebGL2: probeWebGL2(),
    forceStatic,
  });
}

let idle = false;
let scheduled = false;
const idleListeners = new Set<() => void>();

function subscribeIdle(onChange: () => void) {
  idleListeners.add(onChange);
  if (!idle && !scheduled) {
    scheduled = true;
    const reached = () => {
      idle = true;
      idleListeners.forEach((listener) => listener());
    };
    const wait = () =>
      "requestIdleCallback" in window ? window.requestIdleCallback(reached, { timeout: 1500 }) : setTimeout(reached, 300);
    if (document.readyState === "complete") wait();
    else window.addEventListener("load", wait, { once: true });
  }
  return () => {
    idleListeners.delete(onChange);
  };
}

/** False until the page has loaded and the browser is idle — the form always comes first. */
export function useAfterLoadIdle(): boolean {
  return useSyncExternalStore(
    subscribeIdle,
    () => idle,
    () => false,
  );
}
