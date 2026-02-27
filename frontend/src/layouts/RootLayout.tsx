import { Outlet } from "@tanstack/react-router";

import { SiteFooter } from "../components/navigation/SiteFooter";
import { SiteTopNav } from "../components/navigation/SiteTopNav";

export const RootLayout: React.FC = () => {
  return (
    <div className="bg-surface-0 flex min-h-screen flex-col text-white">
      <SiteTopNav />
      <main className="relative flex-1">
        <Outlet />
      </main>
      <SiteFooter />
    </div>
  );
};
