import { Alert, AlertDescription, AlertTitle } from "../../../components/ui/alert";

// ====================================================================
// StatusAlert — describes a single alert for the pure component to render.
// Each page builds its own array of these from its lifecycle state.
// ====================================================================

/** Describes a single status alert banner. */
export interface StatusAlert {
  /** Color scheme — neutral (white), purple (extraction), or error (red). */
  variant: "neutral" | "purple" | "error";
  /** Optional icon rendered to the left of the title (e.g. Loader2, Clock3). */
  icon?: React.ReactNode;
  /** Alert heading (rendered uppercase). */
  title: string;
  /** Body text below the heading. */
  description: string;
}

/** Style config per variant — border/bg for the Alert wrapper, text colors for title + description. */
const VARIANT_CONFIG = {
  neutral: {
    alertVariant: "default" as const,
    alertClass: "rounded-md border-white/15 bg-[#111111]",
    titleClass: "text-xs tracking-normal text-white/90 uppercase",
    descClass: "text-[11px] text-white/55",
  },
  purple: {
    alertVariant: "default" as const,
    alertClass: "rounded-md border-purple-500/30 bg-purple-500/6",
    titleClass: "text-xs tracking-normal text-purple-200 uppercase",
    descClass: "text-[11px] text-purple-200/80",
  },
  error: {
    alertVariant: "destructive" as const,
    alertClass: "rounded-md border-red-500/45 bg-red-950/30 text-red-200",
    titleClass: "text-xs tracking-normal text-red-200 uppercase",
    descClass: "text-[11px] text-red-200/90",
  },
};

/**
 * Renders a list of status alert banners. Pure presentational component —
 * each page builds its own alerts array based on its lifecycle state.
 * Returns null when the array is empty.
 */
export const StatusAlerts: React.FC<{ alerts: StatusAlert[] }> = ({ alerts }) => {
  if (alerts.length === 0) return null;

  return (
    <div className="space-y-2.5 font-mono">
      {alerts.map((alert, i) => {
        const config = VARIANT_CONFIG[alert.variant];
        return (
          <Alert key={i} variant={config.alertVariant} className={config.alertClass}>
            {alert.icon}
            <AlertTitle className={config.titleClass}>{alert.title}</AlertTitle>
            <AlertDescription className={config.descClass}>{alert.description}</AlertDescription>
          </Alert>
        );
      })}
    </div>
  );
};
