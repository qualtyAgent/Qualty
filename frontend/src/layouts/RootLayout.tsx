import { Outlet } from "@tanstack/react-router";

import { SiteFooter } from "../components/navigation/SiteFooter";
import { SiteTopNav } from "../components/navigation/SiteTopNav";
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
    <div className="flex min-h-screen flex-col bg-[#050505] text-white">
      <SiteTopNav />
      <main className="relative flex-1">
        <Outlet />
      </main>
      <SiteFooter />
    </div>
  );
};
