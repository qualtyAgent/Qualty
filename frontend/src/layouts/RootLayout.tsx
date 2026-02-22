import type { FC } from "react";

import { Outlet } from "@tanstack/react-router";

import { isComingSoonMode } from "../constants/site";

export const RootLayout: FC = () => {
  if (isComingSoonMode) {
    return (
      <div className="bg-surface-0 min-h-screen text-white">
        <main className="relative min-h-screen">
          <Outlet />
        </main>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-black text-white">
      <main className="relative min-h-screen">
        <Outlet />
      </main>
    </div>
  );
};
