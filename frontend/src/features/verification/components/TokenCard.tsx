import { Globe } from "lucide-react";

import type { DomainCheckResult, Token } from "../../../api/types";
import { CopyableAddress } from "../../../components/CopyableAddress";
import { TokenImage } from "../../../components/TokenImage";
import { cn } from "../../../lib/utils";
import { cleanUrl } from "../../../utils/string";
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

  return (
    <div className={cn("rounded-lg border border-white/12 bg-[#111111] p-4 font-mono", className)}>
      <div className="mb-3.5 flex items-start gap-3">
        <TokenImage src={token.image} symbol={tokenSymbol} size="md" />

        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-center gap-2">
            <p className="text-sm font-semibold text-white">{tokenSymbol}</p>
            <span className="text-white/20">|</span>
            <p className="truncate text-sm text-white/65">{tokenName}</p>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <CopyableAddress
              address={token.address}
              className="min-h-7 rounded-sm pr-1 text-xs text-white/48 hover:text-white/72 focus-visible:ring-2
                focus-visible:ring-white/35 focus-visible:ring-offset-2 focus-visible:ring-offset-[#111111]
                focus-visible:outline-none"
              iconClassName="h-3.5 w-3.5"
            />
            <DomainBadge domainCheck={domainCheck} />
          </div>
        </div>
      </div>

      <div className="space-y-1.5 border-t border-white/8 pt-2.5">
        <DetailRow icon={<img src="/icons/x.svg" alt="" className="h-3.5 w-3.5 opacity-50 brightness-0 invert" />}>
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
