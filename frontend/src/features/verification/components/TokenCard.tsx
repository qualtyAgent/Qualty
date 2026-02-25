import { Check, Copy, Globe, Twitter } from "lucide-react";
import { useState } from "react";

import type { DomainCheckResult, Token } from "../../../api/types";
import { cn } from "../../../lib/utils";
import { cleanUrl, shortenAddress } from "../../../utils/string";
import { DomainBadge } from "./DomainBadge";

interface TokenCardProps {
  /** Token metadata from DexScreener / pump.fun. */
  token: Token;
  /** Domain classification result — passed alongside token for the {@link DomainBadge}. */
  domainCheck: DomainCheckResult | null;
  className?: string;
}

const DetailRow: React.FC<{ icon: React.ReactNode; children: React.ReactNode }> = ({ icon, children }) => {
  return (
    <div className="grid grid-cols-[16px_minmax(0,1fr)] items-center gap-2.5 text-sm leading-5 text-white/70">
      <span className="flex h-4 w-4 items-center justify-center text-white/50">{icon}</span>
      <span className="min-w-0 truncate">{children}</span>
    </div>
  );
};

const toExternalUrl = (url: string): string => {
  if (/^[a-zA-Z][a-zA-Z\d+\-.]*:/.test(url)) return url;
  return `https://${url}`;
};

/** Compact token overview block used on the left side of dashboard analysis. */
export const TokenCard: React.FC<TokenCardProps> = ({ token, domainCheck, className }) => {
  const [imgError, setImgError] = useState(false);
  const [copied, setCopied] = useState(false);

  const tokenSymbol = token.symbol || "TKN";
  const tokenName = token.name || "Token Name";
  const twitterHandle = token.twitter
    ? token.twitter.replace(/^https?:\/\/(x|twitter)\.com\//, "").replace(/^@/, "")
    : null;
  const websiteLabel = token.website ? cleanUrl(token.website) : null;
  const twitterUrl = token.twitter
    ? token.twitter.startsWith("@")
      ? `https://x.com/${token.twitter.slice(1)}`
      : toExternalUrl(token.twitter)
    : null;
  const websiteUrl = token.website ? toExternalUrl(token.website) : null;

  const handleCopyAddress = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(token.address);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1200);
    } catch {
      setCopied(false);
    }
  };

  return (
    <div className={cn("rounded-lg border border-white/12 bg-[#111111] p-4 font-mono", className)}>
      <div className="mb-3.5 flex items-start gap-3">
        {token.image && !imgError ? (
          <img
            src={token.image}
            alt=""
            className="h-11 w-11 rounded-full object-cover"
            onError={() => setImgError(true)}
          />
        ) : (
          <div
            className="bg-surface-3 flex h-11 w-11 items-center justify-center rounded-full text-sm font-semibold
              text-white/70"
          >
            {tokenSymbol.slice(0, 2)}
          </div>
        )}

        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-center gap-2">
            <p className="text-sm font-semibold text-white">{tokenSymbol}</p>
            <span className="text-white/20">|</span>
            <p className="truncate text-sm text-white/65">{tokenName}</p>
          </div>
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => void handleCopyAddress()}
              className="inline-flex min-h-7 items-center gap-1 rounded-sm px-1 font-mono text-[11px] text-white/48
                transition-colors hover:text-white/72 focus-visible:ring-2 focus-visible:ring-white/35
                focus-visible:ring-offset-2 focus-visible:ring-offset-[#111111] focus-visible:outline-none"
              aria-label="Copy contract address"
              title="Copy contract address"
            >
              <span>{shortenAddress(token.address)}</span>
              {copied ? <Check className="h-3.5 w-3.5 text-emerald-300" /> : <Copy className="h-3.5 w-3.5" />}
            </button>
            <DomainBadge domainCheck={domainCheck} />
          </div>
        </div>
      </div>

      <div className="space-y-1.5 border-t border-white/8 pt-2.5">
        <DetailRow icon={<Twitter className="h-4 w-4" />}>
          {twitterHandle && twitterUrl ? (
            <a
              href={twitterUrl}
              target="_blank"
              rel="noreferrer"
              className="truncate rounded-sm text-white/72 transition-colors hover:text-white focus-visible:ring-2
                focus-visible:ring-white/35 focus-visible:ring-offset-2 focus-visible:ring-offset-[#111111]
                focus-visible:outline-none"
            >
              @{twitterHandle}
            </a>
          ) : (
            "No X account linked"
          )}
        </DetailRow>
        <DetailRow icon={<Globe className="h-4 w-4" />}>
          {websiteLabel && websiteUrl ? (
            <a
              href={websiteUrl}
              target="_blank"
              rel="noreferrer"
              className="truncate rounded-sm text-white/72 transition-colors hover:text-white focus-visible:ring-2
                focus-visible:ring-white/35 focus-visible:ring-offset-2 focus-visible:ring-offset-[#111111]
                focus-visible:outline-none"
            >
              {websiteLabel}
            </a>
          ) : (
            "No website linked"
          )}
        </DetailRow>
      </div>
    </div>
  );
};
