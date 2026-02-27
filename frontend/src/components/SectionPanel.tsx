import { cn } from "@/lib/utils";

interface SectionPanelProps {
  /** Uppercase heading shown after the status dot. */
  title: string;
  /**
   * Color of the small status dot next to the title.
   * - `"muted"` — gray dot, `h-2 w-2` (default)
   * - `"purple"` — purple dot, `h-2.5 w-2.5`
   */
  dotColor?: "purple" | "muted";
  /** When true, renders a thin horizontal divider below the title row. */
  hasDivider?: boolean;
  className?: string;
  children: React.ReactNode;
}

/** Dot sizing and color classes keyed by variant. */
const DOT_CLASSES = {
  muted: "h-2 w-2 rounded-full bg-white/25",
  purple: "h-2.5 w-2.5 rounded-full bg-purple-400",
} as const;

/**
 * Reusable section card used across dashboard and verification pages.
 * Provides the consistent "rounded panel with dot + title + optional divider"
 * chrome so individual consumers only supply the inner content.
 */
export const SectionPanel: React.FC<SectionPanelProps> = ({
  title,
  dotColor = "muted",
  hasDivider = false,
  className,
  children,
}) => (
  <section className={cn("bg-surface-1 rounded-lg border border-white/12 p-4", className)}>
    <div className="mb-2.5 flex items-center gap-2.5">
      <span className={DOT_CLASSES[dotColor]} />
      <h3 className="font-mono text-xs tracking-[0.14em] text-white/55 uppercase">{title}</h3>
    </div>
    {hasDivider && <div className="mb-3 border-t border-white/10" />}
    {children}
  </section>
);
