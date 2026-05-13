import { StatusBadge, StatusBadgeVariant } from "../../../components/StatusBadge";
import type { MonitoredTokenStatus } from "../types";

const STATUS_CONFIG: Record<MonitoredTokenStatus, { label: string; variant: StatusBadgeVariant }> = {
  monitoring: { label: "Monitoring", variant: "purple" },
  in_queue: { label: "In Queue", variant: "warning" },
  verifying: { label: "Verifying", variant: "purple-active" },
  verification_complete: { label: "Complete", variant: "success" },
  no_claims: { label: "No Claims", variant: "muted" },
  failed: { label: "Failed", variant: "danger" },
  trigger_failed: { label: "Failed", variant: "danger" },
  // Transient upstream-service issue (e.g. SocialData credit exhaustion) - copy is
  // deliberately generic so it doesn't dox the upstream to non-dev viewers.
  service_error: { label: "Service Issue", variant: "warning" },
};

interface TokenStatusBadgeProps {
  status: MonitoredTokenStatus;
  compact?: boolean;
}

export const TokenStatusBadge: React.FC<TokenStatusBadgeProps> = ({ status, compact }) => {
  // Fallback to "monitoring" config for unknown statuses. This protects stale
  // clients that may receive a row via REST whose status was added on the
  // backend after the bundle was loaded. See KNOWN_MONITOR_STATUSES JSDoc for
  // why the REST path isn't guarded the same way the WebSocket path is.
  const config = STATUS_CONFIG[status] ?? STATUS_CONFIG.monitoring;
  const padding = compact
    ? "min-w-20 justify-center px-2 py-0.5 text-xs"
    : "inline-flex min-w-24 justify-center px-2.5 py-0.5 text-xs";

  return (
    <StatusBadge variant={config.variant} className={padding}>
      {config.label}
    </StatusBadge>
  );
};
