import { Link, useRouterState } from "@tanstack/react-router";

const tabClass = [
  "cursor-pointer rounded-md px-4 py-2.5 text-xs font-medium tracking-wide",
  "transition-colors duration-150 sm:px-3 sm:py-1",
].join(" ");

export const MonitorViewTabs: React.FC = () => {
  const { location } = useRouterState();
  const isHistory = location.pathname === "/monitor/history";

  return (
    <div className="flex items-center gap-1 rounded-lg border border-white/10 bg-white/2 p-0.5">
      <Link
        to="/monitor"
        className={`${tabClass} ${!isHistory ? "bg-white/10 text-white" : "text-white/45 hover:text-white/70"}`}
      >
        Live Feed
      </Link>
      <Link
        to="/monitor/history"
        search={{
          page: 0,
          search: undefined,
          filter: undefined,
          includeNoClaims: undefined,
          sortBy: undefined,
          sortOrder: undefined,
        }}
        className={`${tabClass} ${isHistory ? "bg-white/10 text-white" : "text-white/45 hover:text-white/70"}`}
      >
        History
      </Link>
    </div>
  );
};
