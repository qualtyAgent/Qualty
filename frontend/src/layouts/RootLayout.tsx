import { Outlet, useLocation } from "@tanstack/react-router";
import { useState } from "react";

import { BetaBanner } from "../components/BetaBanner";
import { SiteFooter } from "../components/navigation/SiteFooter";
import { SiteTopNav } from "../components/navigation/SiteTopNav";

/** localStorage key — once dismissed, the banner stays hidden across sessions. */
const BETA_BANNER_STORAGE_KEY = "qualty-beta-dismissed";

/**
 * Height of the beta banner in CSS units. Kept in sync with BetaBanner's
 * py-2.5 + text sizing (~38px). Used as a CSS custom property (--banner-h)
 * so the navbar and dashboard content can offset themselves accordingly.
 */
const BANNER_HEIGHT = "38px";

export const RootLayout: React.FC = () => {
  const location = useLocation();
  const isDashboard = location.pathname.startsWith("/dashboard");

  // Check localStorage once on mount to determine initial dismissed state.
  const [bannerDismissed, setBannerDismissed] = useState(
    () => localStorage.getItem(BETA_BANNER_STORAGE_KEY) === "true",
  );

  const showBanner = isDashboard && !bannerDismissed;

  /** Persist dismissal to localStorage so the banner stays hidden across sessions. */
  const handleDismiss = () => {
    setBannerDismissed(true);
    localStorage.setItem(BETA_BANNER_STORAGE_KEY, "true");
  };

  return (
    // --banner-h drives the navbar's top offset and dashboard content's extra padding.
    // When the banner is hidden, it falls back to 0px via var(--banner-h, 0px).
    <div
      className="bg-surface-0 flex min-h-screen flex-col text-white"
      style={{ "--banner-h": showBanner ? BANNER_HEIGHT : "0px" } as React.CSSProperties}
    >
      {showBanner && <BetaBanner onDismiss={handleDismiss} />}
      <SiteTopNav />
      <main className="relative flex-1">
        <Outlet />
      </main>
      <SiteFooter />
    </div>
  );
};
