"use client";

import React, { useEffect, useRef, useState } from "react";
import { useTranslations } from "use-intl/react";
import { Icon } from "@/components/ui/icons/Icon";
import { HUD_GLASS } from "./hud-format";

const SHOW_MS = 1800;
const LEAVE_MS = 220;

export interface DriveModeToastProps {
  /** The car's drive modes (`LiveTunerState.driveModes`), as its maker named them; none on a car without */
  modes?: readonly string[];
  /** The mode it is in */
  mode?: number;
  /** Only announce changes while driving (hidden in menus, the seat panel and the podium) */
  active: boolean;
}

/**
 * A hybrid's or an electric car's drive mode, named for a moment when it changes (the drive mode key, a controller's
 * button, the MFD's ERS dial): the HUD's glass pill under the camera's, in a `role="status"` live region so assistive
 * technology announces it too
 */
export function DriveModeToast({ modes, mode, active }: DriveModeToastProps) {
  const [shown, setShown] = useState<{ label: string; name: string; seq: number } | null>(null);
  const [leaving, setLeaving] = useState(false);
  // The modes by their names: the telemetry may hand over a new list of the same car's modes each frame
  const car = modes?.join("\n") ?? "";
  const prev = useRef<{ car: string; mode?: number }>({ car, mode });
  const seq = useRef(0);
  const tx = useTranslations("hud.driveModeToast");

  useEffect(() => {
    const before = prev.current;
    prev.current = { car, mode };
    // A change of mode in the same car: not the car's first mode, nor another car's
    if (!active || !modes || modes.length < 2 || mode === undefined || before.car !== car || before.mode === mode) return;
    const name = modes[mode];
    if (!name) return;
    seq.current += 1;
    setShown({ label: tx("label"), name, seq: seq.current });
    setLeaving(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `car` stands for `modes`
  }, [car, mode, active]);

  useEffect(() => {
    if (!active) return;
    const onPreset = (e: Event) => {
      const detail = (e as CustomEvent<{ name?: string; saved?: boolean }>).detail;
      if (!detail?.name) return;
      seq.current += 1;
      setShown({
        label: detail.saved ? tx("presetSaved") : tx("presetLabel"),
        name: detail.name,
        seq: seq.current,
      });
      setLeaving(false);
    };
    window.addEventListener("lc:mps-preset", onPreset);
    return () => window.removeEventListener("lc:mps-preset", onPreset);
  }, [active, tx]);

  useEffect(() => {
    if (!active && shown) setShown(null);
  }, [active, shown]);

  const shownSeq = shown?.seq;
  useEffect(() => {
    if (shownSeq === undefined) return;
    const leave = window.setTimeout(() => setLeaving(true), SHOW_MS - LEAVE_MS);
    const gone = window.setTimeout(() => setShown(null), SHOW_MS);
    return () => {
      window.clearTimeout(leave);
      window.clearTimeout(gone);
    };
  }, [shownSeq]);

  return (
    <div
      role="status"
      aria-live="polite"
      aria-atomic="true"
      className="pointer-events-none fixed top-[max(8rem,calc(env(safe-area-inset-top)+7rem))] left-1/2 z-30 flex -translate-x-1/2 justify-center short:top-[max(5.5rem,calc(env(safe-area-inset-top)+4.75rem))]"
    >
      {shown ? (
        <div
          key={shown.seq}
          className={`${leaving ? "lc-np-out" : "lc-np-in"} flex max-w-[calc(100cqw-2rem)] flex-col items-center gap-0.5 rounded-lc-tile px-4 py-2 text-center shadow-lc-pop ${HUD_GLASS}`}
        >
          <span className="lc-mono text-[10px] tracking-[0.08em] text-lc-slate uppercase">{shown.label}</span>
          <span className="inline-flex items-center gap-2 text-[13px] font-semibold tracking-[0.04em] text-lc-chalk">
            <Icon name="ers" size="sm" className="text-lc-info" />
            <span>{shown.name}</span>
          </span>
        </div>
      ) : null}
    </div>
  );
}
