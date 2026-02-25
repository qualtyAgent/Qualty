import { Check, Copy } from "lucide-react";
import { useState } from "react";

import { shortenAddress } from "../utils/string";

interface CopyableAddressProps {
  /** Full Solana address to copy to clipboard. */
  address: string;
  /** Additional CSS classes for the outer wrapper. */
  className?: string;
}

/**
 * Shortened address with a copy icon. Clicking either the text or the
 * icon copies the full address to clipboard and briefly shows a checkmark.
 *
 * Calls `e.preventDefault()` + `e.stopPropagation()` so it works safely
 * inside parent `<Link>` or `<a>` elements without triggering navigation.
 */
export const CopyableAddress: React.FC<CopyableAddressProps> = ({ address, className = "" }) => {
  const [copied, setCopied] = useState(false);

  const handleCopy = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    void navigator.clipboard.writeText(address).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    });
  };

  return (
    <button
      type="button"
      onClick={handleCopy}
      className={`inline-flex cursor-pointer items-center gap-1 font-mono transition-colors ${className}`}
      title="Copy contract address"
    >
      <span>{shortenAddress(address)}</span>
      {copied ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
    </button>
  );
};
