"use client";

/**
 * After the engine stalls a second time in a drive on the manual clutch, a short note that Auto clutch would stop it,
 * with a button that turns it on. Shown once on this device: it goes after a while, with Not now or with the button,
 * and is not offered again. It never takes the focus from driving.
 */
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useTranslations } from "use-intl/react";
import { Button } from "@/components/ui";
import type { TelemetrySource } from "@/components/F1TelemetryHud";

export const STALL_PROMPT_KEY = "librecorsa.stall-prompt";
/** How long the note stays on screen (ms) */
export const STALL_PROMPT_MS = 15_000;
/** The stall that brings the note up: the second of a drive */
export const STALL_PROMPT_AFTER = 2;

const noSubscribe = () => () => {};
const notStalled = () => false;

function seenBefore(): boolean {
  try {
    return localStorage.getItem(STALL_PROMPT_KEY) === "1";
  } catch {
    return false;
  }
}

function markSeen(): void {
  try {
    localStorage.setItem(STALL_PROMPT_KEY, "1");
  } catch {
    // Storage unavailable: offered again next visit
  }
}

/**
 * `driving`: a drive is on (the count starts again with the next one). `wanted`: the note may show now (Auto clutch
 * off, not paused, nothing over the drive). `source`: the session's telemetry, read for the stall alone
 */
export function StallPrompt({ source, driving, wanted, onTurnOn }: { source: TelemetrySource | null | undefined; driving: boolean; wanted: boolean; onTurnOn: () => void }) {
  const tx = useTranslations("hud.stallPrompt");
  const stalled = useSyncExternalStore(
    source?.subscribe ?? noSubscribe,
    source ? () => source.getSnapshot().engineStalled === true : notStalled,
    notStalled,
  );
  const stalls = useRef(0);
  const [due, setDue] = useState(false);
  const [seen, setSeen] = useState(true);
  useEffect(() => {
    if (!driving) {
      stalls.current = 0;
      setDue(false);
    }
  }, [driving]);
  useEffect(() => {
    if (!stalled || !driving) return;
    stalls.current += 1;
    if (stalls.current >= STALL_PROMPT_AFTER) {
      setSeen(seenBefore());
      setDue(true);
    }
  }, [stalled, driving]);
  const show = due && wanted && !seen;
  const done = () => {
    setSeen(true);
    markSeen();
  };
  useEffect(() => {
    if (!show) return;
    const id = window.setTimeout(done, STALL_PROMPT_MS);
    return () => window.clearTimeout(id);
  }, [show]);
  if (!show) return null;
  return (
    <div
      role="status"
      className="lc-ui-zoom pointer-events-auto fixed top-[calc(env(safe-area-inset-top,0px)+5.5rem)] left-[max(1rem,env(safe-area-inset-left))] right-[max(1rem,env(safe-area-inset-right))] mx-auto z-50 flex w-fit max-w-[36rem] flex-wrap items-center gap-x-3 gap-y-2 rounded-lc-row border border-lc-line bg-lc-carbon/95 py-2 pe-2 ps-4 text-[13px] text-lc-chalk shadow-lc-pop"
    >
      <span className="min-w-0">{tx.rich("text", { b: (chunks) => <b className="font-semibold text-lc-volt">{chunks}</b> })}</span>
      <span className="flex items-center gap-1">
        <Button
          size="sm"
          variant="primary"
          tabIndex={-1}
          onClick={(e) => {
            e.currentTarget.blur();
            done();
            onTurnOn();
          }}
        >
          {tx("turnOn")}
        </Button>
        <Button
          size="sm"
          variant="ghost"
          tabIndex={-1}
          onClick={(e) => {
            e.currentTarget.blur();
            done();
          }}
        >
          {tx("dismiss")}
        </Button>
      </span>
    </div>
  );
}
