import { X } from "lucide-react";

interface BetaBannerProps {
  onDismiss: () => void;
}

/**
 * Site-level beta announcement banner. Renders as a fixed bar above the
 * main navbar to inform users that Qualty is still in beta testing.
 * Dismissable via the X button — parent controls visibility and persistence.
 */
export const BetaBanner: React.FC<BetaBannerProps> = ({ onDismiss }) => {
  return (
    <div
      className="bg-brand fixed top-0 left-0 z-50 flex h-[var(--banner-h)] w-full items-center justify-center px-10
        text-center"
    >
      <p className="text-[11px] leading-tight font-medium tracking-wide text-white sm:text-xs">
        Qualty is in beta testing. Results are not conclusive and we cannot guarantee accuracy at this stage.
      </p>

      {/* Dismiss button — positioned at the right edge of the banner */}
      <button
        type="button"
        onClick={onDismiss}
        className="absolute right-3 cursor-pointer rounded-sm p-1 text-white/70 transition-colors hover:text-white"
        aria-label="Dismiss beta notice"
      >
        <X className="h-3.5 w-3.5" />
      </button>
    </div>
  );
};
