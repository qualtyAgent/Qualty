import { Link, Outlet } from "@tanstack/react-router";
import React from "react";

/* Base styles shared by all nav links */
const navBase =
  "rounded-lg px-3 py-1.5 text-[12px] font-medium transition-colors text-gray-400 hover:bg-white/6 hover:text-gray-200";

/* Extra styles merged onto the link when it matches the current route */
const navActiveProps = { className: "bg-white/8 !text-white" };

export const RootLayout: React.FC = () => {
  return (
    <div className="bg-surface-0 min-h-screen font-sans text-white">
      <header className="bg-surface-1/80 border-b border-white/6 px-6 py-4 backdrop-blur-sm">
        <div className="mx-auto flex max-w-160 items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <h1 className="text-brand text-lg font-bold tracking-tight">LarpScan</h1>
            <span className="rounded-full bg-white/6 px-2 py-0.5 text-[10px] font-medium text-gray-500">beta</span>
          </div>

          <nav className="flex items-center gap-1">
            <Link to="/" activeOptions={{ exact: true }} className={navBase} activeProps={navActiveProps}>
              Browser Agent
            </Link>
            <Link to="/x-claims" className={navBase} activeProps={navActiveProps}>
              X Check
            </Link>
          </nav>
        </div>
      </header>

      <main className="mx-auto max-w-160 px-4 pt-14 pb-16">
        <Outlet />
      </main>
    </div>
  );
};
