/**
 * The flying-lap restart's binding (bindings.ts action `flyingLap`) as its cap reads on the device the player drives
 * with: the wheel's own button, the controller's, else the keyboard's key ("L"). Shown on the time trial panel's
 * Flying lap button, so the player learns the key instead of going through the menu for every restart.
 */
import { t } from "@/i18n/runtime";
import type { PlayerSettings } from "@/lib/settings/player-settings";
import { keyLabel, padButtonLabel } from "./bindings";

/** The bound key or button; null when none is bound on that device and none on the keyboard */
export function flyingLapKeyLabel(s: Pick<PlayerSettings, "device" | "keys" | "padButtons" | "wheel">): string | null {
  if (s.device === "wheel") {
    const b = s.wheel.buttons.flyingLap;
    if (b && !b.hat) return t("game.pedals.button", { number: String(b.button) });
  }
  if (s.device === "controller" || s.device === "wheel") {
    const button = s.padButtons.flyingLap;
    if (button !== null) return padButtonLabel(button);
  }
  const code = s.keys.flyingLap[0];
  return code ? keyLabel(code) : null;
}
