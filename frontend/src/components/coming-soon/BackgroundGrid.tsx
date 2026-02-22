import type { FC, ReactElement } from "react";


export const BackgroundGrid: FC = (): ReactElement => {
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 z-0"
      style={{
        backgroundImage:
          "linear-gradient(to right, rgba(255,255,255,0.06) 1px, transparent 1px)," +
          " linear-gradient(to bottom, rgba(255,255,255,0.06) 1px, transparent 1px)",
        backgroundSize: "80px 80px",
      }}
    />
  );
};
