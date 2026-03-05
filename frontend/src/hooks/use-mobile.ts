import { useEffect, useState } from "react";

/** Viewport width threshold (px) — anything below this is considered mobile. */
const MOBILE_BREAKPOINT = 768;

/** Reactive hook that returns `true` when the viewport is below {@link MOBILE_BREAKPOINT}. */
export const useIsMobile = (): boolean => {
  const [isMobile, setIsMobile] = useState<boolean | undefined>(undefined);

  useEffect(() => {
    const mql = window.matchMedia(`(max-width: ${MOBILE_BREAKPOINT - 1}px)`);
    const onChange = () => {
      setIsMobile(window.innerWidth < MOBILE_BREAKPOINT);
    };
    mql.addEventListener("change", onChange);
    setIsMobile(window.innerWidth < MOBILE_BREAKPOINT);
    return () => mql.removeEventListener("change", onChange);
  }, []);

  return !!isMobile;
};
