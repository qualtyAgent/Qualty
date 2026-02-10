import React from "react";
import { ChainBadge } from "./ChainBadge";
import { DomainBadge } from "./DomainBadge";
import { cleanUrl, shortenAddress, formatUsd } from "../utils";
import { Token, Tier1Result } from "../api/client";

interface TokenCardProps {
  token: Token;
  tier1: Tier1Result | null;
}

export const TokenCard: React.FC<TokenCardProps> = ({ token, tier1 }) => {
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
    <div className="rounded-2xl border border-white/20 bg-black p-5 shadow-lg">
      <div className="mb-3 flex gap-4">
        {token.image ? (
          <img
            src={token.image}
            alt=""
            className="bg-surface-3 h-[72px] w-[72px] flex-shrink-0 rounded-xl object-cover"
            onError={(e) => {
              const placeholder = document.createElement("div");
              placeholder.className =
                "h-[72px] w-[72px] flex-shrink-0 rounded-xl bg-surface-3 flex items-center justify-center text-2xl text-gray-600";
              placeholder.textContent = "?";
              (e.target as HTMLElement).replaceWith(placeholder);
            }}
          />
        ) : (
          <div
            className="bg-surface-3 flex h-[72px] w-[72px] flex-shrink-0 items-center justify-center rounded-xl text-2xl
              text-gray-600"
          >
            ?
          </div>
        )}

        <div className="min-w-0 flex-1">
          <div className="mb-1.5 flex flex-wrap items-baseline gap-2">
            <span className="truncate text-base font-semibold text-white">{token.name}</span>
            <span className="text-brand text-sm font-medium">${token.symbol}</span>
            <ChainBadge chain={token.chain} />
            <DomainBadge tier1={tier1} />
          </div>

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

      <div className="flex gap-4 text-[11px] text-gray-500">
        <span>Address: {shortenAddress(token.address)}</span>
        <span>MCap: {formatUsd(token.marketCap)}</span>
        <span>Liq: {formatUsd(token.liquidity)}</span>
      </div>
    </div>
  );
};
