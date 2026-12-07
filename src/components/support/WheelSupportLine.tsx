"use client";

import React, { useEffect, useState } from "react";
import { useTranslations } from "use-intl/react";
import { withBasePath } from "@/lib/base-path";
import { isStoreBuild } from "@/lib/store-mode";
import { readCardState } from "@/lib/support-card";
import { countSupportPress } from "@/lib/support-press";
import { readPromptState } from "@/lib/support-prompt";

/** When the line was shown: it never comes again */
export const WHEEL_SUPPORT_LINE_KEY = "lc.wheelSupportLine";

const LINK = "text-lc-chalk underline decoration-lc-keyline underline-offset-2 hover:decoration-lc-chalk";

/**
 * Whether the line may show in this browser: never in a store build (no payment links), not shown before, the player
 * has had a real drive (support-prompt.ts counts its days), and the supporter side hasn't said their names wear the
 * Supporter badge (support-card.ts). Without storage, never: "once" couldn't be kept.
 */
function lineDue(): boolean {
  if (isStoreBuild()) return false;
  try {
    const store = window.localStorage;
    if (store.getItem(WHEEL_SUPPORT_LINE_KEY)) return false;
    if (readPromptState(store).driveDays.length === 0) return false;
    return readCardState(store)?.supporter !== true;
  } catch {
    return false;
  }
}

/**
 * One line under a set-up wheel and pedals in Settings, once ever: wheel players have put real money into their gear
 * and are the likeliest to support. Shown for the visit it first appears in (counted as seen then), never again; the
 * support page opens in a new tab. `ready`: the wheel is there, with steering, throttle and brake bound.
 */
export function WheelSupportLine({ ready }: { ready: boolean }) {
  const t = useTranslations("setup.wheel");
  // Asked once per visit to the screen: a line that appears stays until the screen closes
  const [due] = useState(() => typeof window !== "undefined" && lineDue());
  const shown = due && ready;

  useEffect(() => {
    if (!shown) return;
    try {
      window.localStorage.setItem(WHEEL_SUPPORT_LINE_KEY, String(Date.now()));
    } catch {
      // Not kept: lineDue found storage working a moment ago, so this is a full disk, and the line may come again
    }
  }, [shown]);

  if (!shown) return null;
  return (
    <p className="lc-hint m-0 pt-1">
      {t.rich("supportLine", {
        link: (chunks) => (
          <a href={withBasePath("/support")} target="_blank" rel="noopener" onClick={() => countSupportPress("wheel-settings", "page")} className={LINK}>
            {chunks}
          </a>
        ),
      })}
    </p>
  );
}
