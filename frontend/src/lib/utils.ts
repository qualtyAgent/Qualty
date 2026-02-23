import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

/**
 * Merges Tailwind class strings with conflict resolution (`clsx` + `twMerge`).
 *
 * Accepts strings, arrays, objects, and falsy values — `clsx` flattens them
 * into a single string, then `twMerge` deduplicates conflicting Tailwind
 * utilities so the last one wins.
 *
 * @example cn("px-4 py-2", "px-6")           // "py-2 px-6"  — px-6 wins
 * @example cn("text-red-500", isActive && "text-blue-500")  // conditional class
 * @example cn("rounded-md", className)        // merge caller-provided overrides
 */
export const cn = (...inputs: ClassValue[]): string => {
  return twMerge(clsx(inputs));
};
