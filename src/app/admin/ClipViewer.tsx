"use client";

/**
 * A few seconds of cars seen from above, for the owner's review in /admin: race control's incidents (their cars'
 * states around the touch) and players' reports (a clip from the game's replay). Each car's trail, its body at the
 * scrubbed time, and its speed and brake underneath. Seen from above with x to the right and z down, so left and
 * right are the cars' own.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { Button, Segmented } from "@/components/ui";
import { Icon } from "@/components/ui/icons";

/** One car: its states as [ms from the moment looked at, x, z, heading (rad), speed (m/s), brake 0..1, throttle 0..1] */
export interface ClipCar {
  id: string;
  label: string;
  color: string;
  samples: number[][];
}

const CAR_L = 4.8;
const CAR_W = 1.9;
const HEIGHT = 340;

function poseAt(samples: number[][], t: number): number[] | null {
  if (samples.length === 0) return null;
  if (t <= samples[0][0]) return samples[0];
  const last = samples[samples.length - 1];
  if (t >= last[0]) return last;
  let i = 1;
  while (i < samples.length && samples[i][0] < t) i++;
  const a = samples[i - 1];
  const b = samples[i];
  const f = (t - a[0]) / Math.max(1e-6, b[0] - a[0]);
  let dy = b[3] - a[3];
  if (dy > Math.PI) dy -= 2 * Math.PI;
  if (dy < -Math.PI) dy += 2 * Math.PI;
  return a.map((v, k) => (k === 3 ? a[3] + dy * f : v + (b[k] - v) * f));
}

export function ClipViewer({ cars, markMs = 0, outline }: { cars: ClipCar[]; markMs?: number; outline?: number[][][] }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const boxRef = useRef<HTMLDivElement | null>(null);
  const [width, setWidth] = useState(640);
  const span = useMemo(() => {
    let lo = Infinity;
    let hi = -Infinity;
    for (const c of cars) for (const s of c.samples) {
      lo = Math.min(lo, s[0]);
      hi = Math.max(hi, s[0]);
    }
    return Number.isFinite(lo) ? { lo, hi } : { lo: 0, hi: 0 };
  }, [cars]);
  const [t, setT] = useState(markMs);
  const [playing, setPlaying] = useState(false);
  const [rate, setRate] = useState<"1" | "0.25">("0.25");

  useEffect(() => setT(Math.max(span.lo, Math.min(span.hi, markMs))), [markMs, span]);

  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(Math.max(280, Math.floor(el.clientWidth))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    let prev = performance.now();
    const step = (now: number) => {
      const dt = (now - prev) * Number(rate);
      prev = now;
      setT((cur) => {
        const next = cur + dt;
        if (next >= span.hi) {
          setPlaying(false);
          return span.hi;
        }
        return next;
      });
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [playing, rate, span]);

  // Where the picture looks: every car's states, a few metres of room around them
  const view = useMemo(() => {
    let x0 = Infinity;
    let x1 = -Infinity;
    let z0 = Infinity;
    let z1 = -Infinity;
    for (const c of cars) for (const s of c.samples) {
      x0 = Math.min(x0, s[1]);
      x1 = Math.max(x1, s[1]);
      z0 = Math.min(z0, s[2]);
      z1 = Math.max(z1, s[2]);
    }
    if (!Number.isFinite(x0)) return null;
    const pad = 8;
    x0 -= pad;
    x1 += pad;
    z0 -= pad;
    z1 += pad;
    const scale = Math.min(width / (x1 - x0), HEIGHT / (z1 - z0));
    return { x0, z0, scale, ox: (width - (x1 - x0) * scale) / 2, oz: (HEIGHT - (z1 - z0) * scale) / 2 };
  }, [cars, width]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !view) return;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = width * dpr;
    canvas.height = HEIGHT * dpr;
    const g = canvas.getContext("2d");
    if (!g) return;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, width, HEIGHT);
    const px = (x: number) => view.ox + (x - view.x0) * view.scale;
    const pz = (z: number) => view.oz + (z - view.z0) * view.scale;
    // A 10 m grid, for scale
    g.strokeStyle = "rgba(255,255,255,0.05)";
    g.lineWidth = 1;
    const step = 10;
    for (let x = Math.ceil(view.x0 / step) * step; px(x) < width; x += step) {
      g.beginPath();
      g.moveTo(px(x), 0);
      g.lineTo(px(x), HEIGHT);
      g.stroke();
    }
    for (let z = Math.ceil(view.z0 / step) * step; pz(z) < HEIGHT; z += step) {
      g.beginPath();
      g.moveTo(0, pz(z));
      g.lineTo(width, pz(z));
      g.stroke();
    }
    // The circuit's centreline, a run at a time
    g.strokeStyle = "rgba(255,255,255,0.22)";
    g.lineWidth = 1.5;
    for (const run of outline ?? []) {
      g.beginPath();
      run.forEach((p, i) => (i === 0 ? g.moveTo(px(p[0]), pz(p[1])) : g.lineTo(px(p[0]), pz(p[1]))));
      g.stroke();
    }
    for (const c of cars) {
      g.strokeStyle = c.color;
      g.globalAlpha = 0.25;
      g.lineWidth = 2;
      g.beginPath();
      c.samples.forEach((s, i) => (i === 0 ? g.moveTo(px(s[1]), pz(s[2])) : g.lineTo(px(s[1]), pz(s[2]))));
      g.stroke();
      g.globalAlpha = 1;
      g.beginPath();
      let first = true;
      for (const s of c.samples) {
        if (s[0] > t) break;
        if (first) g.moveTo(px(s[1]), pz(s[2]));
        else g.lineTo(px(s[1]), pz(s[2]));
        first = false;
      }
      g.stroke();
      const p = poseAt(c.samples, t);
      if (!p) continue;
      g.save();
      g.translate(px(p[1]), pz(p[2]));
      // Heading atan2(x, z): forward is (sin, cos) on the ground, which is (sin, cos) on the canvas (x right, z down)
      g.rotate(-p[3]);
      const l = CAR_L * view.scale;
      const w = CAR_W * view.scale;
      g.fillStyle = c.color;
      g.fillRect(-w / 2, -l / 2, w, l);
      g.fillStyle = "rgba(255,255,255,0.85)";
      g.fillRect(-w / 2, l / 2 - Math.max(2, l * 0.18), w, Math.max(2, l * 0.18));
      g.restore();
      g.fillStyle = "#fff";
      g.font = "600 12px ui-monospace, monospace";
      g.fillText(c.label, px(p[1]) + 8, pz(p[2]) - 8);
    }
    // 10 m scale bar
    g.fillStyle = "rgba(255,255,255,0.6)";
    g.fillRect(12, HEIGHT - 16, 10 * view.scale, 2);
    g.font = "11px ui-monospace, monospace";
    g.fillText("10 m", 12, HEIGHT - 22);
  }, [cars, view, t, width, outline]);

  // Speed and brake under the picture
  const chart = useMemo(() => {
    const w = 640;
    const h = 90;
    let vMax = 1;
    for (const c of cars) for (const s of c.samples) vMax = Math.max(vMax, s[4] * 3.6);
    const x = (ms: number) => ((ms - span.lo) / Math.max(1, span.hi - span.lo)) * w;
    const y = (kmh: number) => h - (kmh / vMax) * (h - 6) - 3;
    return {
      w,
      h,
      vMax,
      x,
      lines: cars.map((c) => ({
        id: c.id,
        color: c.color,
        speed: c.samples.map((s) => `${x(s[0]).toFixed(1)},${y(s[4] * 3.6).toFixed(1)}`).join(" "),
        brake: c.samples.map((s) => `${x(s[0]).toFixed(1)},${(h - s[5] * (h - 6) - 3).toFixed(1)}`).join(" "),
      })),
    };
  }, [cars, span]);

  if (!view) return <p className="lc-body m-0 text-lc-slate">No states to show.</p>;
  return (
    <div className="flex flex-col gap-2" ref={boxRef}>
      <canvas ref={canvasRef} style={{ width: "100%", height: HEIGHT }} className="rounded-md bg-black/40" aria-label="The cars seen from above" />
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" variant="secondary" icon={<Icon name={playing ? "pause" : "play"} />} onClick={() => (t >= span.hi ? (setT(span.lo), setPlaying(true)) : setPlaying(!playing))}>
          {playing ? "Pause" : "Play"}
        </Button>
        <Segmented aria-label="Speed" size="sm" value={rate} onChange={setRate} options={[{ id: "0.25", label: "¼×" }, { id: "1", label: "1×" }]} />
        <input
          type="range"
          aria-label="Time"
          min={span.lo}
          max={span.hi}
          step={10}
          value={t}
          onChange={(e) => {
            setPlaying(false);
            setT(Number(e.target.value));
          }}
          className="min-w-[160px] flex-1"
        />
        <span className="lc-mono w-[72px] text-right text-[12px] text-lc-slate">{((t - markMs) / 1000).toFixed(2)} s</span>
      </div>
      <svg viewBox={`0 0 ${chart.w} ${chart.h}`} className="h-[90px] w-full" preserveAspectRatio="none" aria-label="Speed (solid) and brake (dashed)">
        {chart.lines.map((l) => (
          <g key={l.id}>
            <polyline points={l.speed} fill="none" stroke={l.color} strokeWidth={1.5} vectorEffect="non-scaling-stroke" />
            <polyline points={l.brake} fill="none" stroke={l.color} strokeWidth={1} strokeDasharray="3 3" opacity={0.7} vectorEffect="non-scaling-stroke" />
          </g>
        ))}
        <line x1={chart.x(markMs)} x2={chart.x(markMs)} y1={0} y2={chart.h} stroke="rgba(255,255,255,0.35)" strokeDasharray="2 3" vectorEffect="non-scaling-stroke" />
        <line x1={chart.x(t)} x2={chart.x(t)} y1={0} y2={chart.h} stroke="#fff" vectorEffect="non-scaling-stroke" />
      </svg>
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-[12px] text-lc-slate">
        {cars.map((c) => {
          const p = poseAt(c.samples, t);
          return (
            <span key={c.id} className="lc-mono flex items-center gap-1.5">
              <span aria-hidden className="inline-block size-2.5 rounded-full" style={{ backgroundColor: c.color }} />
              {c.label} {p ? `${Math.round(p[4] * 3.6)} km/h · brake ${Math.round(p[5] * 100)}%` : ""}
            </span>
          );
        })}
        <span>Speed solid (top {Math.round(chart.vMax)} km/h), brake dashed. Dotted line: the moment looked at.</span>
      </div>
    </div>
  );
}
