"use client";

import React, { useMemo, useRef } from "react";
import { createPortal } from "react-dom";
import { useTranslations } from "use-intl/react";
import { HUD_BRAKE, HUD_THROTTLE } from "@/components/hud/hud-format";
import { usePhoneLayout } from "@/components/hud/styles/PhoneHud";
import { hudPanelsKey, rememberedHudPanels, useTouchFrame } from "@/components/hud/touch-frame";
import {
  TOUCH_CHROME,
  fitTouchLayout,
  phoneHudKeepOuts,
  placeTouchParts,
  touchButtonSlots,
  touchClusters,
  touchMetrics,
  type Box,
  type PlacedItem,
  type TouchMetrics,
} from "@/lib/input/touch-layout";
import { showsPhoneHud } from "@/lib/settings/hud-layouts";
import { touchOrientation, touchPartsMoved } from "@/lib/settings/touch-parts";
import { useUiZoom } from "@/lib/ui-zoom";
import { useSettingsEnv } from "./env";
import { pct } from "./fields";

const tint = (color: string, p: number) => `color-mix(in srgb, ${color} ${p}%, transparent)`;

/** Two boxes side by side in `b`, `gap` apart (a pedal pair, the two steering buttons) */
function halves(b: Box, gap: number): [Box, Box] {
  const w = (b.w - gap) / 2;
  return [
    { ...b, w },
    { ...b, x: b.x + w + gap, w },
  ];
}

/** The driving buttons' circles in their row's box, filled from the cluster's side and wrapped upwards */
function buttonDots(item: PlacedItem, n: number, m: TouchMetrics): { cx: number; cy: number; r: number }[] {
  const d = m.button * item.scale;
  const gap = m.buttonGap * item.scale;
  const perRow = item.side === "right" ? Math.min(n, m.rowMax) : n;
  const out: { cx: number; cy: number; r: number }[] = [];
  for (let i = 0; i < n; i++) {
    const col = i % perRow;
    const row = Math.floor(i / perRow);
    const x = item.side === "right" ? item.box.x + item.box.w - d - col * (d + gap) : item.box.x + col * (d + gap);
    const y = item.box.y + item.box.h - d - row * (d + gap);
    out.push({ cx: x + d / 2, cy: y + d / 2, r: d / 2 });
  }
  return out;
}

/**
 * The touch controls as they fall on this screen, from the layout the overlay itself draws (touch-layout.ts): the
 * Phone HUD's panels and the pause and camera buttons, then the steering, pedals and driving buttons at the size,
 * distance and height set above, and any the player placed in the layout editor where they put them. It follows the
 * sliders as they move, so the result shows before the drive (and from the pause menu, where the controls are hidden).
 * The car is the busiest one can be (ERS, active aero, headlamps) with the player's gearbox: the overlay makes room
 * for those buttons whichever are up.
 */
export function TouchPlacement() {
  const env = useSettingsEnv();
  const tx = useTranslations("settings.controls.touchPlacement");
  // A stand-in for the overlay's safe frame, outside the menu's zoom, to read the window and its safe area from
  const probe = useRef<HTMLDivElement | null>(null);
  const screen = useTouchFrame(probe);
  const zoom = useUiZoom();
  const phoneSized = usePhoneLayout();
  const { touch, autoGearbox, hud } = env.settings;
  const tilt = touch.tiltSteer;

  const view = useMemo(() => {
    const m = touchMetrics(screen.width, screen.height);
    const slots = touchButtonSlots({ autoGearbox, hasErs: true, hasAero: true, headlights: true }, tilt);
    const clusters = touchClusters(m, { layout: touch.layout, tilt, tiltNote: false, slots });
    // The Phone HUD is what the touch controls drive under, but a third-party layout on a tablet keeps its own: its
    // panels are the ones the overlay saw on this screen with this layout (from the pause menu), if it has
    const hudScale = hud.scale * zoom;
    const phoneHud = showsPhoneHud(hud.preset, { phone: phoneSized, touchControls: true });
    const panels = [
      ...(phoneHud ? phoneHudKeepOuts(screen.width, screen.height, screen.safe, hudScale) : []),
      ...rememberedHudPanels(hudPanelsKey(screen, hud.preset, hudScale)),
    ];
    const fitted = fitTouchLayout({
      width: screen.width,
      height: screen.height,
      safe: screen.safe,
      clusters,
      keepOuts: [TOUCH_CHROME, ...panels],
      size: touch.size,
      inset: touch.inset,
      lift: touch.lift,
    });
    // The busiest car is already the widest it can be
    const orientation = touchOrientation(screen.width, screen.height);
    const fit = placeTouchParts(fitted, { clusters, widest: clusters, frame: fitted.frame }, touch.parts[orientation]);
    return { m, slots, panels, fit, placed: touchPartsMoved(touch.parts, orientation) };
  }, [screen, autoGearbox, tilt, touch.layout, touch.size, touch.inset, touch.lift, touch.parts, hud.preset, hud.scale, zoom, phoneSized]);

  if (screen.width <= 0 || screen.height <= 0) return null;
  const { m, slots, panels, fit, placed } = view;
  const unit = Math.max(screen.width, screen.height) / 100;
  const buttons = touch.layout === "buttons";
  const corner = (b: Box) => Math.min(b.w, b.h) * (buttons ? 0.18 : 0.2);

  return (
    <div className="flex flex-col gap-3 px-1 pt-1">
      {typeof document !== "undefined"
        ? createPortal(<div ref={probe} aria-hidden className="lc-safe-frame pointer-events-none invisible fixed" />, document.body)
        : null}
      <svg
        role="img"
        aria-label={tx("preview")}
        viewBox={`0 0 ${screen.width} ${screen.height}`}
        className="block h-auto max-h-56 w-full"
        preserveAspectRatio="xMidYMid meet"
      >
        <rect
          x={unit * 0.3}
          y={unit * 0.3}
          width={screen.width - unit * 0.6}
          height={screen.height - unit * 0.6}
          rx={unit * 2.4}
          className="fill-lc-well stroke-lc-line"
          strokeWidth={unit * 0.4}
        />
        <g transform={`translate(${screen.safe.left} ${screen.safe.top})`}>
          {panels.map((b, i) => (
            <rect key={`hud-${i}`} x={b.x} y={b.y} width={b.w} height={b.h} rx={unit * 0.8} className="fill-lc-titanium" />
          ))}
          <rect
            x={TOUCH_CHROME.x}
            y={TOUCH_CHROME.y}
            width={TOUCH_CHROME.w}
            height={TOUCH_CHROME.h}
            rx={TOUCH_CHROME.h / 2}
            className="fill-lc-titanium"
          />
          {fit.items.map((it, i) => {
            const key = `${it.side}-${it.id}-${i}`;
            if (it.id === "centre") {
              // Tilt steering's readout along the bottom edge
              const w = m.meterW;
              return <rect key={key} x={it.box.x + (it.box.w - w) / 2} y={it.box.y + it.box.h - 8} width={w} height={4} rx={2} className="fill-lc-chalk/40" />;
            }
            if (it.id === "shiftUp" || it.id === "shiftDown") {
              const r = (it.box.w / 2) * 0.94;
              return (
                <circle
                  key={key}
                  cx={it.box.x + it.box.w / 2}
                  cy={it.box.y + it.box.h / 2}
                  r={r}
                  className="fill-lc-chalk/10 stroke-lc-chalk/70"
                  strokeWidth={unit * 0.25}
                />
              );
            }
            if (it.id === "buttons") {
              return buttonDots(it, it.side === "left" ? slots.left : slots.right, m).map((d, j) => (
                <circle key={`${key}-${j}`} cx={d.cx} cy={d.cy} r={d.r * 0.94} className="fill-lc-chalk/10 stroke-lc-chalk/60" strokeWidth={unit * 0.25} />
              ));
            }
            if (it.id === "pedals" || it.id === "brake" || it.id === "throttle") {
              const parts: [Box, string][] =
                it.id === "pedals"
                  ? (() => {
                      const [brake, throttle] = halves(it.box, (buttons ? m.holdGap : m.pedalGap) * it.scale);
                      return [
                        [brake, HUD_BRAKE],
                        [throttle, HUD_THROTTLE],
                      ];
                    })()
                  : [[it.box, it.id === "brake" ? HUD_BRAKE : HUD_THROTTLE]];
              return parts.map(([b, color], j) => (
                <rect
                  key={`${key}-${j}`}
                  x={b.x}
                  y={b.y}
                  width={b.w}
                  height={b.h}
                  rx={corner(b)}
                  style={{ fill: tint(color, 22), stroke: color }}
                  strokeWidth={unit * 0.3}
                />
              ));
            }
            if (it.id === "steer") {
              if (touch.layout === "wheel") {
                const cx = it.box.x + it.box.w / 2;
                const cy = it.box.y + it.box.h / 2;
                const r = Math.min(it.box.w, it.box.h) * 0.44;
                return (
                  <g key={key} className="stroke-lc-chalk/70" strokeWidth={unit * 0.35} fill="none">
                    <circle cx={cx} cy={cy} r={r} className="fill-lc-chalk/10" />
                    <circle cx={cx} cy={cy} r={r * 0.3} />
                    <line x1={cx - r} y1={cy} x2={cx - r * 0.3} y2={cy} />
                    <line x1={cx + r * 0.3} y1={cy} x2={cx + r} y2={cy} />
                    <line x1={cx} y1={cy + r * 0.3} x2={cx} y2={cy + r} />
                  </g>
                );
              }
              const parts = buttons ? halves(it.box, m.holdGap * it.scale) : [it.box];
              return parts.map((b, j) => (
                <rect
                  key={`${key}-${j}`}
                  x={b.x}
                  y={b.y}
                  width={b.w}
                  height={b.h}
                  rx={buttons ? corner(b) : b.h / 2}
                  className="fill-lc-chalk/10 stroke-lc-chalk/70"
                  strokeWidth={unit * 0.3}
                />
              ));
            }
            return null;
          })}
        </g>
      </svg>
      {fit.sizeCapped ? <p className="text-[13px] text-lc-slate tabular-nums">{tx("fits", { size: pct(fit.scale) })}</p> : null}
      {placed ? <p className="text-[13px] text-lc-slate">{tx("placed")}</p> : null}
    </div>
  );
}
