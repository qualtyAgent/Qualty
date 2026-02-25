import { Outlet } from "@tanstack/react-router";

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
    <div className="min-h-screen bg-[#050505] text-white">
      <SiteTopNav />
      <main className="relative min-h-screen">
        <Outlet />
      </main>
    </div>
  );
};
