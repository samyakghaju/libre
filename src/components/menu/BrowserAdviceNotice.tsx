"use client";

import React, { useEffect, useId } from "react";
import { createPortal } from "react-dom";
import { useTranslations } from "use-intl/react";
import { Button, Sheet } from "@/components/ui";
import { Icon } from "@/components/ui/icons/Icon";
import { LOW_FPS, type BrowserAdvice } from "@/lib/render/browser-advice";

/** The browser's own settings pages (typed into the address bar: they can't be links) */
const ADDRESS = {
  chrome: "chrome://settings/system",
  edge: "edge://settings/system",
  firefox: "about:preferences",
  support: "about:support",
} as const;

/** What the page says at its start, before the circuit loads (TrackGate): graphics acceleration off, or the browser */
export type PageStartAdvice = { kind: "software" } | { kind: "browser"; browser: "firefox" | "safari" };

export interface BrowserAdviceNoticeProps {
  advice: BrowserAdvice | PageStartAdvice;
  onDismiss: () => void;
  /**
   * Along the bottom over the menus (the session's notices), or in the top right corner at the page's start, where the
   * loading screen's own prompt holds the bottom ("topBelowToast": under the start's one-line toast)
   */
  placement?: "bottom" | "top" | "topBelowToast";
}

// Bottom: centred. Top: in the top right corner, clear of the loading screen's logo and the title menu's
const PLACEMENT = {
  bottom: "bottom-[calc(env(safe-area-inset-bottom,0px)+4.5rem)] left-[max(1rem,env(safe-area-inset-left))] mx-auto",
  top: "top-[calc(env(safe-area-inset-top,0px)+1rem)]",
  topBelowToast: "top-[calc(env(safe-area-inset-top,0px)+4.5rem)]",
} as const;

/**
 * When the browser is why the game runs slowly (browser-advice.ts): a small card over the menus or the loading screen,
 * said once per device, never while driving. What is wrong in a line, where the switch is, and one button to close it.
 * Nothing underneath is blocked, so the menus stay usable while it is up. The browser note and the 30 fps hold are
 * the quiet ones: no warning sign, one line.
 */
export function BrowserAdviceNotice({ advice, onDismiss, placement = "bottom" }: BrowserAdviceNoticeProps) {
  const tx = useTranslations("menu.browserAdvice");
  const titleId = useId();
  const bodyId = useId();
  const software = advice.kind === "software";
  const browserNote = advice.kind === "browser" ? advice : null;
  const held = advice.kind === "held30" ? advice : null;
  const quiet = browserNote !== null || held !== null;

  useEffect(() => {
    // Esc closes it first, before the menus underneath hear it
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopImmediatePropagation();
      onDismiss();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onDismiss]);

  if (typeof document === "undefined") return null;
  return createPortal(
    // Along the bottom, above the menus' key hints: the top holds the menus' titles and tabs
    <div
      className={`lc-ui-zoom pointer-events-none fixed right-[max(1rem,env(safe-area-inset-right))] ${PLACEMENT[placement]} z-(--z-lc-notice) flex w-fit max-w-[min(34rem,calc(100%-2rem))] justify-center`}
    >
      <Sheet
        role="dialog"
        aria-modal="false"
        aria-labelledby={titleId}
        aria-describedby={bodyId}
        className="lc-toast-in pointer-events-auto flex flex-col gap-4 bg-lc-carbon/95 p-5"
      >
        <div className="flex items-start gap-3">
          <span aria-hidden className={`mt-px inline-flex shrink-0 [&_svg]:size-5 ${quiet ? "text-lc-fog" : "text-lc-caution"}`}>
            <Icon name={software ? "warning" : quiet ? "info" : "graphics"} size="md" />
          </span>
          <div className="flex min-w-0 flex-col gap-2">
            <h2 id={titleId} className="lc-h3 m-0 text-[17px]">
              {tx(software ? "softwareTitle" : browserNote ? "browserTitle" : held ? "held30Title" : "integratedTitle")}
            </h2>
            <p id={bodyId} className="lc-body m-0 text-[14px]">
              {software
                ? tx("softwareBody")
                : browserNote
                  ? tx(browserNote.browser === "firefox" ? "browserBodyFirefox" : "browserBodySafari")
                  : held
                    ? tx(held.touch ? "held30BodyTouch" : "held30Body")
                    : tx("laptop" in advice && advice.laptop ? "integratedBodyLaptop" : "integratedBody", { fps: String(LOW_FPS) })}
            </p>
            {software ? (
              <ul className="m-0 flex list-none flex-col gap-1.5 p-0 text-[13px] leading-snug text-lc-fog">
                <li>{tx("softwareChromium", { chrome: ADDRESS.chrome, edge: ADDRESS.edge })}</li>
                <li>{tx("softwareFirefox", { firefox: ADDRESS.firefox, support: ADDRESS.support })}</li>
              </ul>
            ) : null}
          </div>
        </div>
        <div className="flex justify-end">
          <Button variant="secondary" size="sm" onClick={onDismiss}>
            {tx("gotIt")}
          </Button>
        </div>
      </Sheet>
    </div>,
    document.body,
  );
}
