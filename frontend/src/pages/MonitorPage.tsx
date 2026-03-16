import { useState } from "react";

import { MonitorTable, MonitorToolbar } from "../features/monitor/components/MonitorTable";
import { useMonitorFeed } from "../features/monitor/hooks/useMonitorFeed";
import { useMonitorStore } from "../features/monitor/store";

/**
 * Qualty Monitor — live token feed.
 *
 * Connects to the backend WebSocket at `/ws/monitor` and displays
 * a real-time table of pump.fun tokens that have both a Twitter account
 * and a custom website (utility token filter).
 */
export const MonitorPage: React.FC = () => {
  useMonitorFeed();

  const tokens = useMonitorStore((s) => s.tokens);
  const isConnected = useMonitorStore((s) => s.isConnected);
  const [search, setSearch] = useState("");

  return (
    <section className="bg-surface-0 relative min-h-screen overflow-x-clip text-white">
      <div
        className="bg-brand/8 pointer-events-none absolute top-0 left-1/2 h-[400px] w-[800px] -translate-x-1/2
          rounded-full blur-[120px]"
      />

      <div
        className="relative z-10 mx-auto w-full max-w-[1280px] px-5 pt-[calc(8rem+var(--banner-h,0px))] pb-16 font-mono
          transition-[padding-top] duration-200 md:px-6 lg:px-8"
      >
        <header className="mb-6">
          <div className="flex items-center gap-3">
            <h1
              className="site-display-font text-[clamp(1.25rem,1.7vw,1.55rem)] leading-[1.08] font-semibold
                tracking-[0.02em] text-white uppercase"
            >
              Qualty Monitor
            </h1>

            <div className="flex items-center gap-1.5">
              <span
                className={`inline-block h-2 w-2 rounded-full
                  ${isConnected ? "animate-pulse bg-emerald-400" : "bg-white/25"}`}
              />
              <span className="text-[10px] tracking-wide text-white/40 uppercase">
                {isConnected ? "Live" : "Reconnecting"}
              </span>
            </div>
          </div>
          <p className="mt-2 text-xs text-white/50">
            Live feed of newly launched pump.fun tokens with Twitter + custom website.
          </p>
        </header>

        <div className="mb-4">
          <MonitorToolbar search={search} onSearchChange={setSearch} />
        </div>

        <MonitorTable tokens={tokens} isConnected={isConnected} search={search} />
      </div>
    </section>
  );
};
