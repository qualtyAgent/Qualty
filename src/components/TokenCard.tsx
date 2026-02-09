// ============================================
// TokenCard.tsx — Token information result card
// ============================================
// Displays all the key info about a token after a successful check.
// This is the main visual output of LarpScan — the card users see
// after pasting a contract address.
//
// Layout (top to bottom):
//   1. Token image + name + symbol + chain badge + domain badge
//   2. Link pills (website, DexScreener, Twitter, Telegram)
//   3. Meta row (shortened address, market cap, liquidity)
//
// Follows the stream-dot-fun card pattern:
//   rounded-2xl border border-white/20 bg-black p-5 shadow-lg

import React from "react";
import { ChainBadge } from "./ChainBadge";
import { DomainBadge } from "./DomainBadge";
import { cleanUrl, shortenAddress, formatUsd } from "../utils";
import { Token, Tier1Result } from "../api/client";

interface TokenCardProps {
  token: Token;
  tier1: Tier1Result | null; // null = no website linked
}

export const TokenCard: React.FC<TokenCardProps> = ({ token, tier1 }) => {
  // --- Build the list of external links ---
  // We show clickable pills for each link the token has: websites,
  // DexScreener, Twitter, and Telegram. Each link opens in a new tab.
  const links: { href: string; label: string }[] = [];

  // Add all website links (tokens can have multiple websites listed)
  if (token.websites && token.websites.length > 0) {
    for (const w of token.websites) {
      // Ensure URLs have a protocol so <a href="..."> works correctly.
      // Some DexScreener URLs come without https:// prefix.
      const href = w.url.startsWith("http") ? w.url : "https://" + w.url;
      // Use DexScreener's label if available, otherwise show the clean hostname
      links.push({ href, label: w.label || cleanUrl(w.url) });
    }
  }

  // Add DexScreener link — always useful for checking charts/trading
  if (token.dexUrl) {
    links.push({ href: token.dexUrl, label: "DexScreener" });
  }

  // Add Twitter/X link — extract the @handle from the full URL for display
  if (token.twitter) {
    // Remove the URL prefix to get just the handle:
    // "https://x.com/streamdotfun" → "streamdotfun" → displayed as "@streamdotfun"
    const handle = token.twitter.replace(/^https?:\/\/(x|twitter)\.com\//, "").replace(/^@/, "");
    links.push({ href: token.twitter, label: `@${handle}` });
  }

  // Add Telegram link
  if (token.telegram) {
    links.push({ href: token.telegram, label: "Telegram" });
  }

  return (
    // Card container — matches stream-dot-fun's card style:
    // rounded corners, translucent white border, black bg, shadow
    <div className="rounded-2xl border border-white/20 bg-black p-5 shadow-lg">
      {/* === Top row: image + info === */}
      <div className="mb-3 flex gap-4">
        {/* Token logo image */}
        {token.image ? (
          // If the token has a logo URL, show it.
          // object-cover scales the image to fill the box without distortion.
          // The onError handler replaces the image with a "?" placeholder
          // if the URL is broken or the image fails to load.
          <img
            src={token.image}
            alt=""
            className="bg-surface-3 h-[72px] w-[72px] flex-shrink-0 rounded-xl object-cover"
            onError={(e) => {
              // Replace the broken image with a placeholder div.
              // We use the DOM to swap the element directly.
              const placeholder = document.createElement("div");
              placeholder.className =
                "h-[72px] w-[72px] flex-shrink-0 rounded-xl bg-surface-3 flex items-center justify-center text-2xl text-gray-600";
              placeholder.textContent = "?";
              (e.target as HTMLElement).replaceWith(placeholder);
            }}
          />
        ) : (
          // No image — show a "?" placeholder box
          <div
            className="bg-surface-3 flex h-[72px] w-[72px] flex-shrink-0 items-center justify-center rounded-xl text-2xl
              text-gray-600"
          >
            ?
          </div>
        )}

        {/* Token info: name, symbol, badges */}
        <div className="min-w-0 flex-1">
          {/* Header row with name, symbol, and badge pills */}
          <div className="mb-1.5 flex flex-wrap items-baseline gap-2">
            {/* Token name — truncated with ellipsis if too long */}
            <span className="truncate text-base font-semibold text-white">{token.name}</span>
            {/* Token symbol with $ prefix — brand colored */}
            <span className="text-brand text-sm font-medium">${token.symbol}</span>
            {/* Chain badge (Solana/Base) and domain quality badge */}
            <ChainBadge chain={token.chain} />
            <DomainBadge tier1={tier1} />
          </div>

          {/* === Links row === */}
          {/* Pill-shaped links to external sites — same style as stream-dot-fun's link pills */}
          <div className="flex flex-wrap items-center gap-1.5">
            {links.map((link) => (
              <a
                key={link.href}
                href={link.href}
                target="_blank"
                rel="noopener noreferrer"
                className="rounded bg-white/5 px-2 py-0.5 text-xs text-blue-300 transition-colors duration-200
                  hover:bg-white/10 hover:text-blue-200"
              >
                {link.label}
              </a>
            ))}
          </div>
        </div>
      </div>

      {/* === Bottom meta row === */}
      {/* Address, market cap, and liquidity in muted text */}
      <div className="flex gap-4 text-[11px] text-gray-500">
        <span>Address: {shortenAddress(token.address)}</span>
        <span>MCap: {formatUsd(token.marketCap)}</span>
        <span>Liq: {formatUsd(token.liquidity)}</span>
      </div>
    </div>
  );
};
