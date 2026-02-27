import type { ReactNode } from "react";

import { Separator } from "../../../components/ui/separator";

interface DashboardSurfaceProps {
  title: string;
  subtitle: string;
  inputPanel: ReactNode;
  mainPanel: ReactNode;
  queuePanel: ReactNode;
}

export const DashboardSurface: React.FC<DashboardSurfaceProps> = ({
  title,
  subtitle,
  inputPanel,
  mainPanel,
  queuePanel,
}) => {
  return (
    <div
      className="mx-auto w-full max-w-[1280px] px-5 pt-32 pb-16 font-mono md:px-6 lg:px-8 [&_h2]:font-mono
        [&_h3]:font-mono [&_h4]:font-mono [&_h5]:font-mono [&_h6]:font-mono"
    >
      <header className="mb-6">
        <h1
          className="site-display-font text-[clamp(1.25rem,1.7vw,1.55rem)] leading-[1.08] font-semibold
            tracking-[0.02em] text-white uppercase"
        >
          {title}
        </h1>
        {subtitle ? <p className="mt-1.5 max-w-3xl text-[11px] leading-relaxed text-white/58">{subtitle}</p> : null}
      </header>

      <section id="dashboard-input" className="mb-8">
        {inputPanel}
      </section>

      <section id="dashboard-results" className="mb-8">
        {mainPanel}
      </section>

      <section id="dashboard-queue" className="rounded-lg border border-white/12 bg-[#111111] p-4 md:p-5">
        <div className="mb-3">
          <h2 className="text-[11px] tracking-[0.14em] text-white/64 uppercase">Recent Verifications</h2>
          <p className="mt-1 text-[11px] text-white/50">Queue-backed jobs with live progress and completion history.</p>
        </div>
        <Separator className="mb-3 bg-white/10" />
        {queuePanel}
      </section>
    </div>
  );
};
