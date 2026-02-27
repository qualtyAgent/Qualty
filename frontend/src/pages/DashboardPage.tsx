import { useNavigate } from "@tanstack/react-router";

import { DashboardSurface } from "../features/dashboard/components/DashboardSurface";
import { VerificationForm } from "../features/verification/components/VerificationForm";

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

    void navigate({
      to: "/dashboard/$address",
      params: { address: trimmed },
      search: { force },
    });
  };

  return <DashboardSurface inputPanel={<VerificationForm phase="idle" loading={false} onVerify={handleVerify} />} />;
};
