"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { useTranslations } from "use-intl/react";
import { webHidFfb, wheelFfb } from "@/lib/input/wheel-ffb";
import { Button } from "@/components/ui";

/** How long the notice stays when the player drives off with the wheel unpaired (ms) */
const DRIVING_NOTICE_MS = 10_000;

/**
 * Asks once for the click browser force feedback needs. Wheel auto-setup switches it on, but the browser only lets a
 * page open a wheel from inside a click, so without this the wheel stays silent and nothing says why. Shown while
 * browser force feedback is wanted, a wheel is bound and none is paired: as a prompt with Connect on the title and in
 * the pause menu (`wanted`), and while driving (`driving`) as a short notice that points there, once per page load,
 * since a wheel player has no hand on the mouse and players drove whole sessions without noticing the force
 * feedback was off.
 */
export function FfbPairPrompt({ wanted, driving = false }: { wanted: boolean; driving?: boolean }) {
  const status = useSyncExternalStore(webHidFfb.subscribe, webHidFfb.getStatus, webHidFfb.getStatus);
  const bridge = useSyncExternalStore(wheelFfb.subscribe, wheelFfb.getStatus, wheelFfb.getStatus);
  const [dismissed, setDismissed] = useState(false);
  const [notice, setNotice] = useState<"never" | "showing" | "shown">("never");
  const tx = useTranslations("hud.ffbPairPrompt");
  // With the browser's wheel unpaired the native bridge gives the force feedback when it runs: then the wheel has it
  const bridgeDriving = bridge.connection === "connected" && bridge.device !== null && bridge.error === null;
  const unpaired = status.state === "idle" && !bridgeDriving;
  useEffect(() => {
    if (!driving || !unpaired || dismissed || notice !== "never") return;
    setNotice("showing");
  }, [driving, unpaired, dismissed, notice]);
  useEffect(() => {
    if (notice !== "showing") return;
    const t = window.setTimeout(() => setNotice("shown"), DRIVING_NOTICE_MS);
    return () => window.clearTimeout(t);
  }, [notice]);
  if (driving && unpaired && notice === "showing") {
    return (
      <div
        role="status"
        aria-live="polite"
        className="pointer-events-none fixed top-[max(1rem,env(safe-area-inset-top))] left-1/2 z-(--z-lc-results) -translate-x-1/2 max-w-[min(480px,calc(100%-2rem))]"
      >
        <div className="lc-toast-in flex items-center gap-2.5 rounded-lc-tile border border-lc-caution/40 bg-lc-carbon/95 px-4 py-2.5 text-[13px] leading-snug font-semibold text-lc-chalk shadow-lc-pop">
          <span aria-hidden className="size-2 shrink-0 rounded-full bg-lc-caution" />
          <span>{tx("driving")}</span>
        </div>
      </div>
    );
  }
  if (!wanted || dismissed || !unpaired) return null;
  return (
    <div
      role="dialog"
      aria-label={tx("region")}
      className="lc-ui-zoom in-data-[title-panel]:hidden pointer-events-auto fixed inset-x-0 bottom-[max(1.25rem,env(safe-area-inset-bottom))] z-(--z-lc-menu) mx-auto flex w-fit max-w-[calc(100%-2rem)] flex-wrap items-center gap-3 rounded-lc-row border border-white/10 bg-lc-carbon/95 py-2 pe-2 ps-4 text-lc-chalk shadow-lc-pop"
    >
      <span className="lc-body min-w-0 text-lc-chalk">{tx("text")}</span>
      {/* requestDevice needs this click's user activation, so it runs inside the handler */}
      <Button size="sm" variant="primary" onClick={() => void webHidFfb.connect()}>
        {tx("connect")}
      </Button>
      <Button size="sm" variant="ghost" onClick={() => setDismissed(true)}>
        {tx("dismiss")}
      </Button>
    </div>
  );
}
