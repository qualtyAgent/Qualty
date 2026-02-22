import { Link } from "@tanstack/react-router";

import { Button } from "../ui/button";
import { cn } from "../../lib/utils";
import { SocialIconLink } from "../social/SocialIconLink";
import { SOCIAL_LINKS } from "../social/socialLinks";
import { SiteSection } from "./siteSection";

interface SiteTopNavProps {
  activeSection: SiteSection;
}

const navItemClass = "site-body-font text-sm tracking-[0.2em] uppercase transition-colors hover:text-purple-300";

export const SiteTopNav: React.FC<SiteTopNavProps> = ({ activeSection }) => {
  return (
    <nav className="fixed top-0 left-0 z-40 w-full border-b border-white/15 bg-black/95 backdrop-blur">
      <div className="mx-auto flex h-20 w-full max-w-7xl items-center justify-between px-6">
        <img src="/images/navbar-logo.png" alt="Qualty logo" className="h-8 w-auto object-contain" />

        <div className="flex items-center gap-4 md:gap-6">
          <Link
            to="/"
            className={cn(
              navItemClass,
              activeSection === SiteSection.HOME ? "text-purple-300" : "text-white/60",
              "hidden sm:block",
            )}
          >
            Home
          </Link>

          <Link
            to="/docs"
            className={cn(
              navItemClass,
              activeSection === SiteSection.DOCS ? "text-purple-300" : "text-white/60",
              "hidden sm:block",
            )}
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
            <Link to="/">Analyse</Link>
          </Button>
        </div>
      </div>
    </nav>
  );
};
