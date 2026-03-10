import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";

import { DashboardSurface } from "../features/dashboard/components/DashboardSurface";
import { ScanModeToggle } from "../features/verification/components/ScanModeToggle";
import { TokenAddressForm } from "../features/verification/components/TokenAddressForm";
import type { ScanMode } from "../features/verification/types";

/**
 * Dashboard landing page — shows the verification form and queue table.
 *
 * No results panels are rendered here. When the user submits an address,
 * they're navigated to the appropriate route based on the selected mode:
 * - Full Scan → `/dashboard/$address`
 * - Qualty Sprinter → `/dashboard/quick-scan/$address`
 */
export const DashboardPage: React.FC = () => {
  const navigate = useNavigate();
  const [mode, setMode] = useState<ScanMode>("full");

  const handleVerify = (address: string, force: boolean): void => {
    const trimmed = address.trim();
    if (!trimmed) return;

    if (mode === "sprinter") {
      void navigate({
        to: "/dashboard/quick-scan/$address",
        params: { address: trimmed },
        search: { force: true },
      });
    } else {
      void navigate({
        to: "/dashboard/$address",
        params: { address: trimmed },
        search: { force },
      });
    }
  };

  return (
    <DashboardSurface
      inputPanel={
        <div className="space-y-3">
          <ScanModeToggle currentMode={mode} onModeChange={setMode} />
          <TokenAddressForm onSubmit={handleVerify} />
        </div>
      }
    />
  );
};
