import { Outlet } from "@tanstack/react-router";
import React from "react";

import { isComingSoonMode } from "../constants/site";

export const RootLayout: React.FC = () => {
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
    <div className="bg-surface-0 min-h-screen font-sans text-white">
      {/* Header — brand name + beta badge, centered */}
      <header className="bg-surface-1/80 border-b border-white/6 px-6 py-4 backdrop-blur-sm">
        <div className="mx-auto flex max-w-160 items-center justify-center gap-2">
          <h1 className="text-brand text-lg font-bold tracking-tight">Qualty</h1>
          <span className="rounded-full bg-white/6 px-2 py-0.5 text-[10px] font-medium text-gray-500">beta</span>
        </div>
      </header>

      {/* Main content area — renders the active route */}
      <main className="mx-auto max-w-160 px-4 pt-14 pb-16">
        <Outlet />
      </main>
    </div>
  );
};
