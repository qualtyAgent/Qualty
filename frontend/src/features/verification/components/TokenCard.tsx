import { useState } from "react";

import type { DomainCheckResult, Token } from "../../../api/types";
import { CopyableAddress } from "../../../components/CopyableAddress";
import { cleanUrl, formatUsd } from "../../../utils/string";
import { DomainBadge } from "./DomainBadge";

interface TokenCardProps {
  /** Token metadata from DexScreener / pump.fun. */
  token: Token;
  /** Domain classification result — passed alongside token for the {@link DomainBadge}. */
  domainCheck: DomainCheckResult | null;
}

/** Token metadata card — image, name, symbol, external links, address, market cap, and liquidity. */
export const TokenCard: React.FC<TokenCardProps> = ({ token, domainCheck }) => {
  // Track whether the token image failed to load.
  // When true, we show a symbol placeholder instead of a broken <img>.
  const [imgError, setImgError] = useState(false);

  // Build the list of external links to display on the card
  const links: { href: string; label: string }[] = [];

  if (token.websites && token.websites.length > 0) {
    for (const w of token.websites) {
      const href = w.url.startsWith("http") ? w.url : "https://" + w.url;
      links.push({ href, label: w.label || cleanUrl(w.url) });
    }
  }

  if (token.dexUrl) {
    links.push({ href: token.dexUrl, label: "DexScreener" });
  }

  if (token.twitter) {
    const handle = token.twitter.replace(/^https?:\/\/(x|twitter)\.com\//, "").replace(/^@/, "");
    links.push({ href: token.twitter, label: `@${handle}` });
  }

  if (token.telegram) {
    links.push({ href: token.telegram, label: "Telegram" });
  }

  return (
    <div className="bg-surface-2 rounded-2xl border border-white/8 p-5">
      <div className="mb-4 flex gap-4">
        {/* Token image with rounded corners and a surface-3 fallback background.
            If the image fails to load, show the token symbol as a text fallback. */}
        {token.image && !imgError ? (
          <img
            src={token.image}
            alt=""
            className="bg-surface-3 h-16 w-16 shrink-0 rounded-xl object-cover"
            onError={() => setImgError(true)}
          />
        ) : (
          <div
            className="bg-surface-3 flex h-16 w-16 shrink-0 items-center justify-center rounded-xl text-lg font-semibold
              text-gray-500"
          >
            {token.symbol.slice(0, 2)}
          </div>
        )}

        <div className="min-w-0 flex-1">
          {/* Token name, symbol, and badges */}
          <div className="mb-2 flex flex-wrap items-baseline gap-2">
            <span className="truncate text-base font-semibold text-white">{token.name}</span>
            <span className="text-brand text-sm font-medium">${token.symbol}</span>
            <DomainBadge domainCheck={domainCheck} />
          </div>

          {/* External link pills — each link is a small clickable tag */}
          <div className="flex flex-wrap items-center gap-1.5">
            {links.map((link) => (
              <a
                key={link.href}
                href={link.href}
                target="_blank"
                rel="noopener noreferrer"
                className="bg-surface-3/60 rounded-md px-2 py-0.5 text-[11px] text-gray-400 hover:bg-white/8
                  hover:text-gray-200"
              >
                {link.label}
              </a>
            ))}
          </div>
        </div>
      </div>

      {/* Token metadata row — address (copyable), market cap, liquidity */}
      <div className="flex items-center gap-4 border-t border-white/6 pt-3 text-[11px] text-gray-500">
        <CopyableAddress address={token.address} className="text-gray-500 hover:text-gray-300" />
        <span>MCap {formatUsd(token.marketCap)}</span>
        <span>Liq {formatUsd(token.liquidity)}</span>
      </div>
    </div>
  );
};
