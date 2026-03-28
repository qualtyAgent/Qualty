import { Search } from "lucide-react";

import { Input } from "../../../components/ui/input";
import { EMPTY_FILTER, type FilterChipStatus, type MonitorFilterState } from "../filter";

const filterChipClass = [
  "cursor-pointer rounded-md px-3 py-2.5 text-xs font-medium tracking-wide",
  "transition-colors duration-150 sm:px-2.5 sm:py-1",
].join(" ");

const FILTER_CHIPS: { value: FilterChipStatus; label: string }[] = [
  { value: "monitoring", label: "Monitoring" },
  { value: "in_queue", label: "In Queue" },
  { value: "verifying", label: "Verifying" },
  { value: "verification_complete", label: "Complete" },
  { value: "failed", label: "Failed" },
];

interface MonitorToolbarProps {
  search: string;
  onSearchChange: (value: string) => void;
  filterState: MonitorFilterState;
  onFilterChange: (state: MonitorFilterState) => void;
}

export const MonitorToolbar: React.FC<MonitorToolbarProps> = ({
  search,
  onSearchChange,
  filterState,
  onFilterChange,
}) => {
  const isAllSelected = filterState.active.size === 0;

  const toggleChip = (status: FilterChipStatus): void => {
    const next = new Set(filterState.active);
    if (next.has(status)) {
      next.delete(status);
    } else {
      next.add(status);
    }
    onFilterChange({ ...filterState, active: next });
  };

  const clearAll = (): void => {
    onFilterChange(EMPTY_FILTER);
  };

  return (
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

      <div className="flex flex-col gap-1.5">
        <div className="flex flex-wrap items-center gap-1 rounded-lg border border-white/10 bg-white/2 p-0.5">
          <button
            type="button"
            onClick={clearAll}
            className={`${filterChipClass} ${
              isAllSelected ? "bg-white/10 text-white" : "text-white/45 hover:text-white/70" }`}
          >
            All
          </button>
          {FILTER_CHIPS.map((chip) => (
            <button
              key={chip.value}
              type="button"
              onClick={() => toggleChip(chip.value)}
              className={`${filterChipClass} ${
              filterState.active.has(chip.value) ? "bg-white/10 text-white" : "text-white/45 hover:text-white/70" }`}
            >
              {chip.label}
            </button>
          ))}
        </div>

        {filterState.active.has("verification_complete") && (
          <label className="flex cursor-pointer items-center gap-1.5 self-end text-xs text-white/50">
            <input
              type="checkbox"
              checked={filterState.includeNoClaims}
              onChange={(e) => onFilterChange({ ...filterState, includeNoClaims: e.target.checked })}
              className="accent-brand h-3 w-3 rounded"
            />
            Include tokens with no claims
          </label>
        )}
      </div>
    </div>
  );
};
