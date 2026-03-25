import type { ReactNode } from "react";

import { Separator } from "../../../components/ui/separator";
import { DashboardQueueSection } from "./DashboardQueueSection";

interface DashboardSurfaceProps {
  /** Address input form — always visible at the top of the dashboard. */
  inputPanel: ReactNode;
  /** Main results area. When omitted, the results section is hidden entirely. */
  mainPanel?: ReactNode;
}

/**
 * Shared layout shell for all `/dashboard` routes.
 *
 * Renders the page title, input form, optional results area, and the
 * queue table. Title and queue are hardcoded since they're identical
 * across all dashboard views.
 */
export const DashboardSurface: React.FC<DashboardSurfaceProps> = ({ inputPanel, mainPanel }) => {
  return (
    <div
      className="mx-auto w-full max-w-[1280px] px-5 pt-[calc(8rem+var(--banner-h,0px))] pb-16 font-mono
        transition-[padding-top] duration-200 md:px-6 lg:px-8 [&_h2]:font-mono [&_h3]:font-mono [&_h4]:font-mono
        [&_h5]:font-mono [&_h6]:font-mono"
    >
      <header className="mb-6">
        <h1
          className="site-display-font text-[clamp(1.25rem,1.7vw,1.55rem)] leading-[1.08] font-semibold
            tracking-[0.02em] text-white uppercase"
        >
          Agent Dashboard
          <span className="ml-2 align-baseline font-mono text-[0.6em] font-normal tracking-widest text-white/30">
            v0.5.1
          </span>
        </h1>
      </header>

      <section id="dashboard-input" className="mb-8">
        {inputPanel}
      </section>

      {/* Results section is conditionally rendered — hidden on /dashboard (no token selected),
          visible on /dashboard/:address. The animate-in classes give a smooth fade+slide
          entrance so the queue table below doesn't jump down abruptly on navigation. */}
      {mainPanel && (
        <section
          id="dashboard-results"
          className="animate-in fade-in slide-in-from-top-4 fill-mode-both mb-8 duration-250 ease-out"
        >
          {mainPanel}
        </section>
      )}

      <section id="dashboard-queue" className="bg-surface-1 rounded-lg border border-white/12 p-4 md:p-5">
        <div className="mb-3">
          <h2 className="text-xs tracking-[0.14em] text-white/64 uppercase">Recent Verifications</h2>
          <p className="mt-1 text-xs text-white/50">
            Active jobs and recently completed verifications from the past 24 hours.
          </p>
        </div>
        <Separator className="mb-3 bg-white/10" />
        <DashboardQueueSection />
      </section>
    </div>
  );
};
