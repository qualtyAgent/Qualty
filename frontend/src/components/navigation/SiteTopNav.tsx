import React from "react";

import { Link } from "@tanstack/react-router";

import { Button } from "../ui/button";
import { cn } from "../../lib/utils";
import { SocialIconLink } from "../../features/landing/components/SocialIconLink";
import { SOCIAL_LINKS } from "../../features/landing/constants/socialLinks";

type SiteSection = "scan" | "docs";

interface SiteTopNavProps {
  activeSection: SiteSection;
  ctaLabel: string;
  ctaHref: string;
}

const navItemClass =
  "site-body-font text-[10px] tracking-[0.2em] uppercase transition-colors hover:text-purple-300";

export const SiteTopNav: React.FC<SiteTopNavProps> = ({ activeSection, ctaLabel, ctaHref }) => {
  return (
    <nav className="fixed top-0 left-0 z-40 w-full border-b border-white/15 bg-black/95 backdrop-blur">
      <div className="mx-auto flex h-20 w-full max-w-7xl items-center justify-between px-6">
        <img src="/images/navbar-logo.png" alt="Qualty logo" className="h-8 w-auto object-contain" />

        <div className="flex items-center gap-4 md:gap-6">
          <Link
            to="/"
            className={cn(
              navItemClass,
              activeSection === "scan" ? "text-purple-300" : "text-white/60",
              "hidden sm:block",
            )}
          >
            Home
          </Link>

          <Link
            to="/docs"
            className={cn(
              navItemClass,
              activeSection === "docs" ? "text-purple-300" : "text-white/60",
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
            className="site-subheader-font h-9 cursor-pointer rounded border border-purple-500 bg-black px-5
              text-[10px] font-bold tracking-[0.2em] text-purple-300 uppercase hover:bg-purple-500 hover:text-white"
          >
            <a href={ctaHref}>{ctaLabel}</a>
          </Button>
        </div>
      </div>
    </nav>
  );
};
