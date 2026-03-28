import { Search } from "lucide-react";

import { Input } from "../../../components/ui/input";
import type { HistoryFilter } from "../history-utils";

const filterChipClass = [
  "cursor-pointer rounded-md px-3 py-2.5 text-xs font-medium tracking-wide",
  "transition-colors duration-150 sm:px-2.5 sm:py-1",
].join(" ");

const HISTORY_CHIPS: { value: HistoryFilter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "complete", label: "Complete" },
  { value: "failed", label: "Failed" },
];

interface HistoryToolbarProps {
  search: string;
  onSearchChange: (value: string) => void;
  activeFilter: HistoryFilter;
  onActiveFilterChange: (filter: HistoryFilter) => void;
  includeNoClaims: boolean;
  onIncludeNoClaimsChange: (value: boolean) => void;
}

/** Toolbar for the monitor history view with single-select filter chips and search. */
export const HistoryToolbar: React.FC<HistoryToolbarProps> = ({
  search,
  onSearchChange,
  activeFilter,
  onActiveFilterChange,
  includeNoClaims,
  onIncludeNoClaimsChange,
}) => (
  <div className="flex flex-col gap-2.5 sm:flex-row sm:items-start sm:justify-between">
    <div className="relative w-full sm:max-w-xs sm:flex-1">
      <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-white/30" />
      <Input
        type="text"
        placeholder="Search by name, symbol, address..."
        value={search}
        onChange={(e) => onSearchChange(e.target.value)}
        className="focus-visible:border-brand h-8 border-white/12 bg-white/3 pl-8 text-xs text-white/80
          placeholder:text-white/30"
      />
    </div>

    <div className="flex flex-col items-end gap-1.5">
      <div className="flex items-center gap-1 rounded-lg border border-white/10 bg-white/2 p-0.5">
        {HISTORY_CHIPS.map((chip) => (
          <button
            key={chip.value}
            type="button"
            onClick={() => onActiveFilterChange(chip.value)}
            className={`${filterChipClass} ${
            activeFilter === chip.value ? "bg-white/10 text-white" : "text-white/45 hover:text-white/70" }`}
          >
            {chip.label}
          </button>
        ))}
      </div>

      {activeFilter === "complete" && (
        <label className="flex cursor-pointer items-center gap-1.5 pr-0.5 text-xs text-white/50">
          <input
            type="checkbox"
            checked={includeNoClaims}
            onChange={(e) => onIncludeNoClaimsChange(e.target.checked)}
            className="accent-brand h-3 w-3 rounded"
          />
          Include no claims
        </label>
      )}
    </div>
  </div>
);
