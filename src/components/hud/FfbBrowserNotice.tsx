"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "use-intl/react";
import { useFfbBrowserBlock } from "@/components/menu/useFfbBrowserBlock";
import { useGamepads } from "@/components/menu/useMenuNav";
import { Button } from "@/components/ui";
import { isWheelForNotice } from "@/lib/input/ffb-browser";

const DISMISSED_KEY = "librecorsa.ffb-browser-notice";

/**
 * Once per device, when a wheel is plugged into a browser that can't give it force feedback (Firefox, Safari, any
 * phone or tablet browser, or a page that isn't secure): forces need Chrome or Edge, and the wheel still steers.
 * Players had gone looking for a broken setting. Never for pads, keyboard or touch, nor where WebHID works or the
 * bridge is connected. Dismissing it is remembered here.
 */
export function FfbBrowserNotice({ wanted }: { wanted: boolean }) {
  const info = useFfbBrowserBlock();
  // Only polled where it could show: a WebHID browser never reads the pads for it
  const pads = useGamepads(wanted && info !== null);
  const [dismissed, setDismissed] = useState(true);
  const tx = useTranslations("hud.ffbBrowserNotice");
  useEffect(() => {
    try {
      setDismissed(localStorage.getItem(DISMISSED_KEY) === "1");
    } catch {
      setDismissed(false);
    }
  }, []);
  if (!wanted || dismissed || !info || !pads.some(isWheelForNotice)) return null;
  const dismiss = () => {
    setDismissed(true);
    try {
      localStorage.setItem(DISMISSED_KEY, "1");
    } catch {
      // Storage unavailable: shown again next visit
    }
  };
  const b = (chunks: React.ReactNode) => <b className="font-semibold text-lc-volt">{chunks}</b>;
  const text =
    info.block === "insecure"
      ? tx.rich("textInsecure", { b })
      : info.browser
        ? tx.rich("textNamed", { b, browser: info.browser })
        : tx.rich("text", { b });
  return (
    <div
      role="dialog"
      aria-label={tx("label")}
      data-ffb-browser-notice={info.block}
      className="lc-ui-zoom in-data-[title-panel]:hidden pointer-events-auto fixed bottom-[calc(env(safe-area-inset-bottom,0px)+1.25rem)] left-[max(1rem,env(safe-area-inset-left))] right-[max(1rem,env(safe-area-inset-right))] mx-auto z-50 flex w-fit max-w-[40rem] items-center gap-3 rounded-lc-row border border-lc-line bg-lc-carbon/95 py-2 pe-2 ps-4 text-[13px] text-lc-chalk shadow-lc-pop"
    >
      <span className="min-w-0">{text}</span>
      <Button size="sm" variant="ghost" onClick={dismiss}>
        {tx("dismiss")}
      </Button>
    </div>
  );
}
