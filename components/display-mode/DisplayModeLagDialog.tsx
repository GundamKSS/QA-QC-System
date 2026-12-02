"use client";

import { useEffect, useId, useRef } from "react";
import {
  DISPLAY_MODE_COPY,
  DISPLAY_MODE_OPTIONS,
  type DisplayPreference,
  type LagPromptReason,
  type LagPromptRecommendation,
} from "@/lib/display-mode/rules";
import {
  dismissDisplayLagPrompt,
  resolveDisplayLagPrompt,
  useDisplayMode,
} from "@/lib/display-mode/store";
import "./display-mode-lag-dialog.css";

const OPTION_DESCRIPTIONS = new Map<DisplayPreference, string>(
  DISPLAY_MODE_OPTIONS.map((option) => [option.value, option.description]),
);

const CHOICE_LABELS: Record<DisplayPreference, string> = {
  lite: DISPLAY_MODE_COPY.lagPromptChoiceLiteLabel,
  auto: DISPLAY_MODE_COPY.lagPromptChoiceAutoLabel,
  full: DISPLAY_MODE_COPY.lagPromptChoiceFullLabel,
};

function promptCopy(
  reason: LagPromptReason | null,
  recommended: LagPromptRecommendation,
): { title: string; description: string } {
  if (reason === "hardware-spec") {
    return recommended === "auto"
      ? {
          title: DISPLAY_MODE_COPY.hardwareAutoTitle,
          description: DISPLAY_MODE_COPY.hardwareAutoDescription,
        }
      : {
          title: DISPLAY_MODE_COPY.hardwareLiteTitle,
          description: DISPLAY_MODE_COPY.hardwareLiteDescription,
        };
  }
  return recommended === "auto"
    ? {
        title: DISPLAY_MODE_COPY.lagAutoTitle,
        description: DISPLAY_MODE_COPY.lagAutoDescription,
      }
    : {
        title: DISPLAY_MODE_COPY.lagLiteTitle,
        description: DISPLAY_MODE_COPY.lagLiteDescription,
      };
}

/**
 * Lightweight native `<dialog>` shown on first visit for low/mid-spec devices or when
 * runtime stutter is detected while running in default `"full"` display mode, letting
 * the user choose how this device should render for the current and future visits.
 */
export function DisplayModeLagDialog() {
  const { lagPromptOpen, lagPromptReason, lagPromptRecommended } = useDisplayMode();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const recommendedBtnRef = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const descId = useId();

  useEffect(() => {
    const element = dialogRef.current;
    if (!lagPromptOpen || !element) return;

    const previousOverflow = document.body.style.overflow;
    if (!element.open) {
      element.showModal();
    }
    document.body.style.overflow = "hidden";
    recommendedBtnRef.current?.focus();

    return () => {
      if (element.open) element.close();
      document.body.style.overflow = previousOverflow;
    };
  }, [lagPromptOpen]);

  if (!lagPromptOpen) return null;

  const { title, description } = promptCopy(lagPromptReason, lagPromptRecommended);
  const orderedChoices: readonly DisplayPreference[] =
    lagPromptRecommended === "auto" ? ["auto", "lite", "full"] : ["lite", "auto", "full"];

  return (
    <dialog
      ref={dialogRef}
      data-display-lag-dialog="true"
      aria-modal="true"
      aria-labelledby={titleId}
      aria-describedby={descId}
      className="display-lag-dialog"
      onCancel={(event) => {
        event.preventDefault();
        dismissDisplayLagPrompt();
      }}
      onClick={(event) => {
        if (event.target === dialogRef.current) {
          dismissDisplayLagPrompt();
        }
      }}
    >
      <div className="flex items-start gap-3.5 p-5 pb-4">
        <div
          aria-hidden="true"
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-amber-500/40 bg-amber-500/10 text-amber-400"
        >
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
            className="h-5 w-5"
          >
            <path d="M12 9v4" />
            <path d="M12 17h.01" />
            <path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0Z" />
          </svg>
        </div>

        <div className="min-w-0 flex-1 space-y-1.5">
          <h2 id={titleId} className="text-base font-semibold leading-snug text-ti-50">
            {title}
          </h2>
          <p id={descId} className="text-xs leading-relaxed text-ti-300">
            {description}
          </p>
        </div>
      </div>

      <div className="space-y-2 px-5 pb-4">
        {orderedChoices.map((choiceValue) => {
          const isRecommended = choiceValue === lagPromptRecommended;
          return (
            <button
              key={choiceValue}
              ref={isRecommended ? recommendedBtnRef : undefined}
              type="button"
              onClick={() => resolveDisplayLagPrompt(choiceValue)}
              className={`display-lag-dialog-btn flex min-h-14 w-full cursor-pointer flex-col items-start gap-0.5 rounded-control border p-3.5 text-left transition-colors ${
                isRecommended
                  ? "border-ember-500 bg-ember-500/10 hover:bg-ember-500/15"
                  : "border-carbon-700 bg-carbon-900/50 hover:border-carbon-600"
              }`}
            >
              <span className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-semibold text-ti-50">
                  {CHOICE_LABELS[choiceValue]}
                </span>
                {isRecommended && (
                  <span className="rounded-full border border-ember-500/50 bg-ember-500/15 px-2 py-0.5 text-[10px] font-semibold text-ember-400">
                    {DISPLAY_MODE_COPY.lagPromptRecommendedBadge}
                  </span>
                )}
              </span>
              <span className="text-xs leading-relaxed text-ti-300">
                {OPTION_DESCRIPTIONS.get(choiceValue)}
              </span>
            </button>
          );
        })}
      </div>

      <div className="flex justify-end border-t border-carbon-700/70 bg-carbon-850/75 px-5 py-3">
        <button
          type="button"
          onClick={() => dismissDisplayLagPrompt()}
          className="display-lag-dialog-btn inline-flex min-h-11 cursor-pointer items-center justify-center rounded-control border border-carbon-600/60 bg-carbon-800 px-4 text-sm font-medium text-ti-200 transition-colors hover:border-carbon-600 hover:bg-carbon-900/60 hover:text-ti-50"
        >
          {DISPLAY_MODE_COPY.lagPromptLaterButton}
        </button>
      </div>
    </dialog>
  );
}
