import { useNavigate } from "@tanstack/react-router";

import { SiteFooter } from "../components/navigation/SiteFooter";
import { DashboardQueueSection } from "../features/dashboard/components/DashboardQueueSection";
import { DashboardResultsPlaceholder } from "../features/dashboard/components/DashboardResultsPlaceholder";
import { DashboardSurface } from "../features/dashboard/components/DashboardSurface";
import { VerificationForm } from "../features/verification/components/VerificationForm";

/**
 * Dashboard landing page for production usage.
 * Keeps input, results placeholders, and queue visible at all times.
 */
export const DashboardPage: React.FC = () => {
  const navigate = useNavigate();

  const handleVerify = (address: string, force: boolean): void => {
    const trimmed = address.trim();
    if (!trimmed) return;

    void navigate({
      to: "/dashboard/$address",
      params: { address: trimmed },
      state: (prev) => ({ ...prev, force }),
    });
  };

  return (
    <section className="flex min-h-screen flex-col">
      <DashboardSurface
        title="Agent Dashboard"
        subtitle=""
        inputPanel={<VerificationForm phase="idle" loading={false} onVerify={handleVerify} />}
        mainPanel={<DashboardResultsPlaceholder />}
        queuePanel={<DashboardQueueSection />}
      />
      <SiteFooter />
    </section>
  );
};
