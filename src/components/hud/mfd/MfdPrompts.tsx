"use client";

/*
 * The MFD's button prompts, as the F1 games draw theirs: the controller's own glyphs (Xbox letters, PlayStation
 * shapes, a generic pad's positions) for the buttons the player has bound, or the keys when they drive on the keyboard.
 */
import React, { useEffect, useState } from "react";
import { useInputMode } from "@/components/menu/input-mode";
import { KeyCap, PadGlyph, type PadButtonName } from "@/components/ui/prompts";
import { keyLabel, padButtonLabel, type KeyBindings, type PadButtonBindings } from "@/lib/input/bindings";
import { loadPlayerSettings, subscribePlayerSettings } from "@/lib/settings/player-settings";

/** What a prompt stands for: the D-pad's two axes, the MFD button (tap), and open / close */
export type MfdControl = "vertical" | "horizontal" | "page" | "toggle";

/** Standard-mapping buttons 0..15 as prompt glyphs (beyond them: a wheel's or a button box's numbered button) */
const STANDARD_GLYPH: readonly PadButtonName[] = [
  "a",
  "b",
  "x",
  "y",
  "lb",
  "rb",
  "lt",
  "rt",
  "view",
  "menu",
  "l3",
  "r3",
  "dpad-up",
  "dpad-down",
  "dpad-left",
  "dpad-right",
];

interface Bindings {
  pad: PadButtonBindings;
  keys: KeyBindings;
}

function useBindings(): Bindings {
  const [b, setB] = useState<Bindings | null>(null);
  useEffect(() => {
    const read = () => {
      const s = loadPlayerSettings();
      setB({ pad: s.padButtons, keys: s.keys });
    };
    read();
    return subscribePlayerSettings(read);
  }, []);
  return b ?? { pad: {} as PadButtonBindings, keys: {} as KeyBindings };
}

/** The D-pad's keys are fixed (the MFD's own: , . − =); the MFD button and open / close are rebindable */
const KEYS_FOR: Record<"vertical" | "horizontal", [string, string]> = { vertical: ["-", "="], horizontal: [",", "."] };

const PadButton: React.FC<{ button: number; family: ReturnType<typeof useInputMode>["family"] }> = ({ button, family }) =>
  button >= 0 && button < STANDARD_GLYPH.length ? (
    <PadGlyph button={STANDARD_GLYPH[button]} family={family} />
  ) : (
    <KeyCap>{padButtonLabel(button)}</KeyCap>
  );

/** The glyph(s) for one control, in the input last used; null when it has no button */
export const ControlGlyph: React.FC<{ control: MfdControl }> = ({ control }) => {
  const input = useInputMode();
  const { pad, keys } = useBindings();
  if (input.mode === "pad") {
    if (control === "vertical" || control === "horizontal") {
      const [a, b] = control === "vertical" ? [pad.mfdUp, pad.mfdDown] : [pad.mfdPrev, pad.mfdNext];
      if (a === 12 && b === 13) return <PadGlyph button="dpad-vertical" family={input.family} />;
      if (a === 14 && b === 15) return <PadGlyph button="dpad-horizontal" family={input.family} />;
      if (a == null && b == null) return null;
      return (
        <span className="inline-flex items-center gap-0.5">
          {a != null ? <PadButton button={a} family={input.family} /> : null}
          {b != null ? <PadButton button={b} family={input.family} /> : null}
        </span>
      );
    }
    // Open / close on a pad is the MFD button held (the F1 games' way), else a button of its own
    const button = control === "page" ? pad.mfdPage : (pad.mfdPage ?? pad.mfd);
    return button == null ? null : <PadButton button={button} family={input.family} />;
  }
  if (control === "vertical" || control === "horizontal") {
    const [a, b] = KEYS_FOR[control];
    return (
      <span className="inline-flex items-center gap-0.5">
        {/* Lifted off the baseline, so they sit in the middle of their caps as the other keys' signs do */}
        <KeyCap>{a === "," ? <span className="relative -top-[3px]">,</span> : a}</KeyCap>
        <KeyCap>{b === "." ? <span className="relative -top-[3px]">.</span> : b}</KeyCap>
      </span>
    );
  }
  // A letter key before Insert and the like: every keyboard has the letters
  const bound = (control === "page" ? keys.mfdPage : keys.mfd) ?? [];
  const code = bound.find((c) => c.startsWith("Key")) ?? bound[0];
  return code ? <KeyCap>{keyLabel(code)}</KeyCap> : null;
};

/** Open / close on a pad is the MFD button held, as in the F1 games (the label says "Hold"), when it has a button */
export function useCloseIsHold(): boolean {
  const input = useInputMode();
  const { pad } = useBindings();
  return input.mode === "pad" && pad.mfdPage != null;
}
