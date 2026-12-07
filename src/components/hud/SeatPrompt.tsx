"use client";

/**
 * The first time the player drives in a cockpit view (cockpit or dash), a short note that the seat and the field of
 * view can be set, and how (#21: the seat panel only opened by holding the camera key, which nobody found). Shown once:
 * it goes after a while or with Not now, and either way is not offered again. It never takes the focus from driving.
 */
import { useEffect, useState } from "react";
import { useTranslations } from "use-intl/react";
import { Button } from "@/components/ui";
import { t } from "@/i18n/runtime";
import { keyLabel, padButtonLabel } from "@/lib/input/bindings";
import type { PlayerSettings } from "@/lib/settings/player-settings";

export const SEAT_PROMPT_KEY = "librecorsa.seat-prompt";
/** How long the note stays on screen (ms) */
export const SEAT_PROMPT_MS = 12_000;

/** The note is not needed any more: shown, dismissed, or the seat panel found another way */
export function markSeatPromptSeen(): void {
  try {
    localStorage.setItem(SEAT_PROMPT_KEY, "1");
  } catch {
    // Storage unavailable: offered again next visit
  }
}

/**
 * The camera binding as its cap reads on the device the player drives with: the wheel's own button, the controller's,
 * else the keyboard's key. Holding it opens the seat panel
 */
export function seatKeyLabel(s: Pick<PlayerSettings, "device" | "keys" | "padButtons" | "wheel">): string {
  if (s.device === "wheel") {
    const b = s.wheel.buttons.camera;
    if (b && !b.hat && !b.axisPress) return t("game.pedals.button", { number: String(b.button) });
  }
  if (s.device === "controller" && s.padButtons.camera !== null) return padButtonLabel(s.padButtons.camera);
  return keyLabel(s.keys.camera[0]);
}

/** `holdLabel`: the camera key or pad button, as the player's device names it; holding it opens the seat panel */
export function SeatPrompt({ wanted, holdLabel, onAdjust }: { wanted: boolean; holdLabel: string; onAdjust: () => void }) {
  const tx = useTranslations("hud.seatPrompt");
  const [seen, setSeen] = useState(true);
  // Read again each time it would show: the seat panel opened another way marks it seen too
  useEffect(() => {
    if (!wanted) return;
    try {
      setSeen(localStorage.getItem(SEAT_PROMPT_KEY) === "1");
    } catch {
      setSeen(false);
    }
  }, [wanted]);
  const show = wanted && !seen;
  const done = () => {
    setSeen(true);
    markSeatPromptSeen();
  };
  // Shown once: it goes by itself after a while, and is not offered again
  useEffect(() => {
    if (!show) return;
    const id = window.setTimeout(done, SEAT_PROMPT_MS);
    return () => window.clearTimeout(id);
  }, [show]);
  if (!show) return null;
  return (
    <div
      role="status"
      className="lc-ui-zoom pointer-events-auto fixed top-[calc(env(safe-area-inset-top,0px)+5.5rem)] left-[max(1rem,env(safe-area-inset-left))] right-[max(1rem,env(safe-area-inset-right))] mx-auto z-50 flex w-fit max-w-[36rem] flex-wrap items-center gap-x-3 gap-y-2 rounded-lc-row border border-lc-line bg-lc-carbon/95 py-2 pe-2 ps-4 text-[13px] text-lc-chalk shadow-lc-pop"
    >
      <span className="min-w-0">{tx.rich("text", { key: holdLabel, b: (chunks) => <b className="font-semibold text-lc-volt">{chunks}</b> })}</span>
      <span className="flex items-center gap-1">
        <Button
          size="sm"
          variant="primary"
          tabIndex={-1}
          onClick={(e) => {
            e.currentTarget.blur();
            done();
            onAdjust();
          }}
        >
          {tx("adjust")}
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
