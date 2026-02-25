import { Link } from "@tanstack/react-router";

import { Button } from "../ui/button";
import { cn } from "../../lib/utils";
import { SocialIconLink } from "../social/SocialIconLink";
import { SOCIAL_LINKS } from "../social/socialLinks";

/** Shared Tailwind classes for nav link items. */
const navItemClass =
  "site-header-font rounded-sm px-1.5 py-1 text-[11px] font-medium tracking-[0.14em] text-white/72 uppercase " +
  "transition-colors duration-200 hover:text-white focus-visible:outline-none focus-visible:ring-2 " +
  "focus-visible:ring-white/35 focus-visible:ring-offset-2 focus-visible:ring-offset-black";

/** Fixed top navigation bar with logo, section links, social icons, and CTA button. */
export const SiteTopNav: React.FC = () => {
  return (
    <nav
      className="fixed top-0 left-0 z-40 w-full border-b border-white/12 bg-black/55 backdrop-blur-xl
        supports-[backdrop-filter]:bg-black/45"
    >
      <div className="mx-auto flex h-[4.75rem] w-full max-w-7xl items-center justify-between px-6 md:px-8">
        <img src="/images/navbar-logo.png" alt="Qualty logo" className="h-8 w-auto object-contain" />

        <div className="flex items-center gap-4 md:gap-6">
          {/* TanStack Router applies activeProps/inactiveProps based on the current route. */}
          <Link
            to="/"
            activeOptions={{ exact: true }}
            activeProps={{ className: cn(navItemClass, "hidden text-white sm:block") }}
            inactiveProps={{ className: cn(navItemClass, "hidden sm:block") }}
          >
            Home
          </Link>

          <Link
            to="/queue"
            activeProps={{ className: cn(navItemClass, "text-purple-300", "hidden sm:block") }}
            inactiveProps={{ className: cn(navItemClass, "text-white/60", "hidden sm:block") }}
          >
            Queue
          </Link>

          <Link
            to="/docs"
            activeProps={{ className: cn(navItemClass, "hidden text-white sm:block") }}
            inactiveProps={{ className: cn(navItemClass, "hidden sm:block") }}
          >
            Docs
          </Link>

          <div className="flex items-center">
            {SOCIAL_LINKS.map((link) => (
              <SocialIconLink key={link.href} {...link} />
            ))}
          </div>

          <Button
            asChild
            className="site-header-font h-9 cursor-pointer rounded-md border border-white/22 bg-white/[0.03] px-5
              text-[11px] font-semibold tracking-[0.12em] text-white/86 uppercase transition-colors duration-200
              hover:bg-white hover:text-black focus-visible:ring-2 focus-visible:ring-white/40
              focus-visible:ring-offset-2 focus-visible:ring-offset-black"
          >
            <Link to="/dashboard">Dashboard</Link>
          </Button>
        </div>
      </div>
    </nav>
  );
};
