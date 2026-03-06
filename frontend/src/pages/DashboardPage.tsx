import { useNavigate } from "@tanstack/react-router";

import { DashboardSurface } from "../features/dashboard/components/DashboardSurface";
import { VerificationForm } from "../features/verification/components/VerificationForm";
import { useVerificationStore } from "../features/verification/store";

/**
 * Dashboard landing page — shows the verification form and queue table.
 *
 * No results panels are rendered here. When the user submits an address,
 * they're navigated to `/dashboard/$address` where the full verification
 * lifecycle runs.
 */
export const DashboardPage: React.FC = () => {
  const navigate = useNavigate();

  const handleVerify = (address: string, force: boolean): void => {
    const trimmed = address.trim();
    if (!trimmed) return;

    // Sprinter results are never cached, so always pass force=true to ensure
    // the auto-trigger fires on the details page. Without this, the details
    // page would wait for a second Verify click.
    const currentMode = useVerificationStore.getState().mode;
    const effectiveForce = currentMode === "sprinter" || force;

    void navigate({
      to: "/dashboard/$address",
      params: { address: trimmed },
      search: { force: effectiveForce },
    });
  };

  return <DashboardSurface inputPanel={<VerificationForm onVerify={handleVerify} />} />;
};
