import type React from "react";

import { ArrowIcon } from "../content/overlay/icons";

/**
 * Toolbar popup shown when the user clicks the Qualty icon in Chrome's action
 * bar. Intentionally minimal — a "here's what this extension is" panel rather
 * than a control surface; the actual verification UI lives inline on DEX pages.
 *
 * Layout fills the whole popup window edge-to-edge (no outer padding, no
 * rounded shell — the window chrome already clips the corners). Sections:
 *   1. Hero    — logo + name + tagline + version pill
 *   2. Works on — DEX chips (horizontal wrap, clickable to each DEX)
 *   3. Footer   — Website / X / Docs link rows
 */

const SUPPORTED_DEXES = [
  { label: "Pump.fun", href: "https://pump.fun" },
  { label: "DexScreener", href: "https://dexscreener.com" },
  { label: "Axiom", href: "https://axiom.trade" },
  { label: "GMGN", href: "https://gmgn.ai" },
  { label: "Padre", href: "https://trade.padre.gg" },
] as const;

const LINKS = [
  { label: "Website", href: "https://qualty.io" },
  { label: "X / Twitter", href: "https://x.com/qualty_agent" },
  { label: "Docs", href: "https://qualty.io/docs" },
] as const;

const version = chrome.runtime.getManifest().version;
const logoUrl = chrome.runtime.getURL("images/logo.png");

const SECTION_HEADER_CLASSES = "text-[10.5px] font-semibold tracking-[0.22em] text-white/45 uppercase";
const DIVIDER_CLASSES = "h-px bg-white/[0.06]";
const DEX_CHIP_CLASSES = [
  "inline-flex items-center rounded-full border border-white/10 bg-white/[0.03] px-3 py-1",
  "text-[12px] font-medium text-white/80 transition-colors",
  "hover:border-white/20 hover:bg-white/[0.06] hover:text-white",
].join(" ");

export const PopupApp: React.FC = () => (
  <div className="flex w-[340px] flex-col bg-[color:var(--color-surface-1)] text-white">
    <div className="flex flex-col items-center px-6 pt-8 pb-7 text-center">
      <img src={logoUrl} alt="Qualty" className="h-16 w-16" />
      <h1 className="mt-4 text-[22px] leading-none font-bold tracking-[-0.02em] text-white">Qualty</h1>
      <p className="mt-2 text-[13px] leading-[1.5] text-white/55">
        Claim verification for Solana tokens — inline on the DEXes you already trade on.
      </p>
      <span
        className="mt-4 inline-flex items-center rounded-full bg-[color:var(--color-brand-muted)] px-2.5 py-0.5
          text-[10.5px] font-semibold tracking-[0.18em] text-[color:var(--color-brand-soft)] uppercase ring-1
          ring-[color:var(--color-brand)]/25"
      >
        v{version}
      </span>
    </div>

    <div className={DIVIDER_CLASSES} />

    <div className="space-y-3 px-6 py-5">
      <h3 className={SECTION_HEADER_CLASSES}>Works on</h3>
      <div className="flex flex-wrap gap-1.5">
        {SUPPORTED_DEXES.map((d) => (
          <a key={d.href} href={d.href} target="_blank" rel="noreferrer noopener" className={DEX_CHIP_CLASSES}>
            {d.label}
          </a>
        ))}
      </div>
    </div>

    <div className={DIVIDER_CLASSES} />

    <div className="flex flex-col">
      {LINKS.map((link, i) => (
        <a
          key={link.href}
          href={link.href}
          target="_blank"
          rel="noreferrer noopener"
          className={`group flex items-center justify-between gap-2 px-6 py-3 text-[13.5px] font-medium text-white/80
          transition-colors hover:bg-white/[0.02] hover:text-white ${
          i > 0
              ? "border-t border-white/[0.04]"
              : "" }`}
        >
          {link.label}
          <ArrowIcon className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5" />
        </a>
      ))}
    </div>
  </div>
);
