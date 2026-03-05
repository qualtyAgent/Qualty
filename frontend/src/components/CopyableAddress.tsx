import { Check, Copy } from "lucide-react";
import { useState } from "react";

import { cn } from "@/lib/utils";

import { shortenAddress } from "../utils/string";

interface CopyableAddressProps {
  /** Full Solana address to copy to clipboard. */
  address: string;
  /** Additional CSS classes for the outer `<button>` wrapper. */
  className?: string;
  /** Override the default icon sizing classes (applied to both Copy and Check icons). */
  iconClassName?: string;
}

/**
 * Shortened address with a copy icon. Clicking either the text or the
 * icon copies the full address to clipboard and briefly shows a checkmark.
 *
 * Calls `e.preventDefault()` + `e.stopPropagation()` so it works safely
 * inside parent `<Link>` or `<a>` elements without triggering navigation.
 */
export const CopyableAddress: React.FC<CopyableAddressProps> = ({ address, className = "", iconClassName = "" }) => {
  const [copied, setCopied] = useState(false);

  const handleCopy = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    void navigator.clipboard.writeText(address).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
      return;
    });
  };

  return (
    <button
      type="button"
      onClick={handleCopy}
      className={`inline-flex cursor-pointer items-center gap-2 font-mono transition-colors ${className}`}
      title="Copy contract address"
    >
      <span>{shortenAddress(address)}</span>
      {copied ? (
        <Check className={cn("h-3 w-3 text-emerald-300", iconClassName)} />
      ) : (
        <Copy className={cn("h-3 w-3", iconClassName)} />
      )}
    </button>
  );
};
