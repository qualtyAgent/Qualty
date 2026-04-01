import { ArrowDown, ArrowUp, ArrowUpDown } from "lucide-react";

import type { SortDirection, SortField } from "./monitor-table.utils";

interface SortHeaderProps {
  label: string;
  field: SortField;
  activeField: SortField | null;
  direction: SortDirection;
  onSort: (field: SortField) => void;
  className?: string;
}

export const SortHeader: React.FC<SortHeaderProps> = ({ label, field, activeField, direction, onSort, className }) => {
  const isActive = activeField === field;
  const Icon = isActive ? (direction === "asc" ? ArrowUp : ArrowDown) : ArrowUpDown;

  return (
    <th
      scope="col"
      className={`cursor-pointer px-2.5 font-medium transition-colors select-none hover:text-white/70 md:px-3
        ${className ?? ""}`}
      onClick={() => onSort(field)}
    >
      <span className="inline-flex items-center gap-1">
        {label}
        <Icon className={`h-3 w-3 ${isActive ? "text-white/60" : "text-white/25"}`} />
      </span>
    </th>
  );
};
