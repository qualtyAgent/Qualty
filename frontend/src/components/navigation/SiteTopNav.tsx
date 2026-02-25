import { Link } from "@tanstack/react-router";

import { Button } from "../ui/button";
import { cn } from "../../lib/utils";
import { SocialIconLink } from "../social/SocialIconLink";
import { SOCIAL_LINKS } from "../social/socialLinks";

/** Shared Tailwind classes for nav link items. */
const navItemClass = "site-body-font text-sm tracking-[0.2em] uppercase transition-colors hover:text-purple-300";

/** Fixed top navigation bar with logo, section links, social icons, and CTA button. */
export const SiteTopNav: React.FC = () => {
  return (
    <nav className="fixed top-0 left-0 z-40 w-full border-b border-white/15 bg-black/95 backdrop-blur">
      <div className="mx-auto flex h-20 w-full max-w-7xl items-center justify-between px-6">
        <img src="/images/navbar-logo.png" alt="Qualty logo" className="h-8 w-auto object-contain" />

        <div className="flex items-center gap-4 md:gap-6">
          {/* TanStack Router applies activeProps/inactiveProps based on the current route. */}
          <Link
            to="/"
            activeOptions={{ exact: true }}
            activeProps={{ className: cn(navItemClass, "text-purple-300", "hidden sm:block") }}
            inactiveProps={{ className: cn(navItemClass, "text-white/60", "hidden sm:block") }}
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
            activeProps={{ className: cn(navItemClass, "text-purple-300", "hidden sm:block") }}
            inactiveProps={{ className: cn(navItemClass, "text-white/60", "hidden sm:block") }}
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
            className="site-subheader-font h-9 cursor-pointer rounded border border-purple-500 bg-black px-5 text-sm
              font-bold tracking-[0.2em] text-purple-300 uppercase hover:bg-purple-500 hover:text-white"
          >
            <Link to="/verifications">Verify</Link>
          </Button>
        </div>
      </div>
    </nav>
  );
};
