import { useState } from "react";

import { cn } from "@/lib/utils";

/** Pixel size presets for the token avatar. */
const SIZE_CLASSES = {
  /** 32×32px — used in queue rows and compact lists. */
  sm: {
    container: "h-8 w-8",
    text: "text-[10px] text-white/50",
  },
  /** 44×44px — used in the token detail card. */
  md: {
    container: "h-11 w-11",
    text: "text-sm font-semibold text-white/70",
  },
} as const;

interface TokenImageProps {
  /** Full image URL. When `undefined` or broken, the symbol fallback renders instead. */
  src: string | undefined;
  /** Token ticker symbol — the first 2 characters are shown in the fallback circle. */
  symbol: string;
  /** Size preset for the avatar circle. */
  size: keyof typeof SIZE_CLASSES;
  className?: string;
}

/**
 * Token avatar with automatic fallback. Shows the token image when available;
 * falls back to a circle with the first 2 characters of the symbol when the
 * image is missing or fails to load.
 */
export const TokenImage: React.FC<TokenImageProps> = ({ src, symbol, size, className }) => {
  /* Tracks whether the `<img>` fired an error event (broken URL, 404, etc.).
     When true the component switches to the symbol-letter fallback. */
  const [imgError, setImgError] = useState(false);

  const { container, text } = SIZE_CLASSES[size];

  if (src && !imgError) {
    return (
      <img
        src={src}
        alt=""
        className={cn(container, "rounded-full object-cover", className)}
        onError={() => setImgError(true)}
      />
    );
  }

  return (
    <div
      className={cn(
        "bg-surface-3 flex items-center justify-center rounded-full border border-white/12",
        container,
        text,
        className,
      )}
    >
      {symbol.slice(0, 2)}
    </div>
  );
};
