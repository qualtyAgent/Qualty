import { cn } from "../../../lib/utils";
import type { ScanMode } from "../types";

interface ScanModeToggleProps {
  /** Which toggle button is active. */
  currentMode: ScanMode;
  /** Called when the user clicks the other mode's button. */
  onModeChange: (mode: ScanMode) => void;
  /** Disables both buttons (e.g. while a scan is running). */
  disabled?: boolean;
}

/** Shared Tailwind classes for mode toggle buttons. */
const MODE_BUTTON_BASE = `cursor-pointer rounded-md px-3 py-1.5 text-[10px] font-semibold tracking-[0.1em] uppercase
  transition-all duration-150`;

/**
 * Full Scan / Qualty Sprinter toggle — lets the user pick which
 * pipeline to run. Rendered alongside the TokenAddressForm by each
 * page; the page decides what happens on mode change (navigate,
 * update local state, etc.).
 */
export const ScanModeToggle: React.FC<ScanModeToggleProps> = ({ currentMode, onModeChange, disabled }) => (
  <div className="flex items-center gap-1.5">
    <button
      type="button"
      onClick={() => onModeChange("full")}
      disabled={disabled}
      className={cn(
        MODE_BUTTON_BASE,
        currentMode === "full"
          ? "border-brand/45 bg-brand/12 border text-purple-200"
          : "border border-white/10 bg-white/3 text-white/50 hover:bg-white/6 hover:text-white/70",
        disabled && "cursor-not-allowed opacity-50",
      )}
    >
      Full Scan
    </button>
    <button
      type="button"
      onClick={() => onModeChange("sprinter")}
      disabled={disabled}
      className={cn(
        MODE_BUTTON_BASE,
        currentMode === "sprinter"
          ? "border-brand/45 bg-brand/12 border text-purple-200"
          : "border border-white/10 bg-white/3 text-white/50 hover:bg-white/6 hover:text-white/70",
        disabled && "cursor-not-allowed opacity-50",
      )}
    >
      Qualty Sprinter
    </button>
  </div>
);
