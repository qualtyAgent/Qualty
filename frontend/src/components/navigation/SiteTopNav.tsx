import { Link, useLocation, useMatchRoute } from "@tanstack/react-router";
import { ChevronRight, Menu } from "lucide-react";

import { DOC_NAV, DOC_PAGES } from "../../features/docs/constants";
import { cn } from "../../lib/utils";
import { SocialIconLink } from "../social/SocialIconLink";
import { SOCIAL_LINKS } from "../social/socialLinks";
import { Button } from "../ui/button";
import { Sheet, SheetClose, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from "../ui/sheet";

/** Shared Tailwind classes for nav link items. */
const navItemClass =
  "site-header-font rounded-sm px-1.5 py-1 text-[11px] font-medium tracking-[0.14em] text-white/72 uppercase " +
  "transition-colors duration-200 hover:text-white focus-visible:outline-none focus-visible:ring-2 " +
  "focus-visible:ring-white/35 focus-visible:ring-offset-2 focus-visible:ring-offset-black";

/** Shared Tailwind classes for the Dashboard CTA button (active/inactive variants applied via Link props). */
const dashboardBtnBase =
  "site-header-font ml-2 inline-flex h-9 items-center justify-center cursor-pointer rounded-md border px-4 " +
  "text-[10px] font-semibold tracking-[0.12em] uppercase transition-colors duration-200 focus-visible:ring-2 " +
  "focus-visible:ring-white/40 focus-visible:ring-offset-2 focus-visible:ring-offset-black md:px-5 md:text-[11px]";

/** Mobile menu link styles — larger tap targets for touch. */
const mobileNavLink = cn(
  "site-header-font flex w-full items-center justify-between rounded-lg px-3 py-3.5",
  "text-[13px] font-medium tracking-[0.1em] text-white/75 uppercase",
  "transition-colors duration-150 active:bg-white/5",
);

/** Mobile docs sub-nav link — indented, slightly smaller. */
const mobileDocLink = cn(
  "site-body-font flex w-full items-center rounded-md px-3 py-2.5",
  "text-[13px] leading-snug text-white/55 transition-colors duration-150 active:bg-white/5",
);

/** Fixed top navigation bar with logo, section links, social icons, and CTA button. */
export const SiteTopNav: React.FC = () => {
  const location = useLocation();
  const matchRoute = useMatchRoute();
  const isDocsRoute = Boolean(matchRoute({ to: "/docs" }));
  const activeDocSlug = location.hash.replace("#", "");

  return (
    <nav
      className="bg-surface-0/50 fixed top-(--banner-h,0px) left-0 z-40 w-full border-b border-white/12 backdrop-blur-md
        transition-[top] duration-200"
    >
      <div className="mx-auto flex h-19 w-full max-w-7xl items-center justify-between px-4 sm:px-6 md:px-8">
        {/* Logo links back to the landing page for easy navigation. */}
        <Link to="/">
          <img src="/images/navbar-logo.png" alt="Qualty logo" className="h-7 w-auto object-contain sm:h-8" />
        </Link>

        {/* ── Desktop navigation (hidden below md) ──────────────────── */}
        <div className="hidden items-center gap-2 md:flex md:gap-3 lg:gap-4">
          {/* TanStack Router applies activeProps/inactiveProps based on the current route. */}
          <Link
            to="/"
            activeOptions={{ exact: true }}
            activeProps={{ className: cn(navItemClass, "hidden text-brand hover:text-brand md:block") }}
            inactiveProps={{ className: cn(navItemClass, "hidden md:block") }}
          >
            Home
          </Link>

          <Link
            to="/waitlist"
            activeProps={{ className: cn(navItemClass, "hidden text-brand hover:text-brand md:block") }}
            inactiveProps={{ className: cn(navItemClass, "hidden md:block") }}
          >
            Developer Access
          </Link>

          <Link
            to="/docs"
            activeProps={{ className: cn(navItemClass, "hidden text-brand hover:text-brand md:block") }}
            inactiveProps={{ className: cn(navItemClass, "hidden md:block") }}
          >
            Docs
          </Link>

          <Link
            to="/monitor"
            activeProps={{ className: cn(navItemClass, "hidden text-brand hover:text-brand md:block") }}
            inactiveProps={{ className: cn(navItemClass, "hidden md:block") }}
          >
            Monitor
          </Link>

          {SOCIAL_LINKS.map((link) => (
            <SocialIconLink key={link.href} {...link} className="hidden md:inline-flex" />
          ))}

          <Link
            to="/dashboard"
            activeProps={{
              className: cn(dashboardBtnBase, "border-brand/40 bg-brand/10 text-brand hover:bg-brand/20"),
            }}
            inactiveProps={{
              className: cn(
                dashboardBtnBase,
                "border-white/22 bg-white/[0.03] text-white/86 hover:bg-white hover:text-black",
              ),
            }}
          >
            Dashboard
          </Link>
        </div>

        {/* ── Mobile hamburger menu (visible below md) ──────────────── */}
        <Sheet>
          <SheetTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              className="h-9 w-9 cursor-pointer border border-white/12 bg-[#111111]/20 text-white/84 hover:bg-white/10
                hover:text-white focus-visible:ring-2 focus-visible:ring-purple-300/60 md:hidden"
              aria-label="Open site menu"
            >
              <Menu className="h-4 w-4" />
            </Button>
          </SheetTrigger>

          <SheetContent
            side="left"
            className="gap-0 border-white/12 bg-[#0a0a0a] p-0 text-white data-[state=closed]:duration-150
              data-[state=open]:duration-300 md:max-w-[320px]"
            showCloseButton
          >
            {/* ── Header with logo ────────────────────────────────── */}
            <SheetHeader className="border-b border-white/8 px-4 py-4">
              <SheetTitle className="flex items-center">
                <img src="/images/navbar-logo.png" alt="Qualty" className="h-6 w-auto object-contain" />
              </SheetTitle>
            </SheetHeader>

            {/* ── Scrollable menu body ────────────────────────────── */}
            <div className="custom-scrollbar flex min-h-0 flex-1 flex-col overflow-y-auto">
              {/* Primary navigation links */}
              <div className="border-b border-white/8 px-2 py-3">
                <SheetClose asChild>
                  <Link
                    to="/"
                    activeOptions={{ exact: true }}
                    className={cn(mobileNavLink, location.pathname === "/" && "text-brand")}
                  >
                    Home
                    <ChevronRight className="h-3.5 w-3.5 text-white/25" />
                  </Link>
                </SheetClose>

                <SheetClose asChild>
                  <Link to="/waitlist" className={cn(mobileNavLink, location.pathname === "/waitlist" && "text-brand")}>
                    Developer Access
                    <ChevronRight className="h-3.5 w-3.5 text-white/25" />
                  </Link>
                </SheetClose>

                <SheetClose asChild>
                  <Link to="/docs" className={cn(mobileNavLink, isDocsRoute && "text-brand")}>
                    Docs
                    <ChevronRight className="h-3.5 w-3.5 text-white/25" />
                  </Link>
                </SheetClose>

                <SheetClose asChild>
                  <Link
                    to="/monitor"
                    className={cn(mobileNavLink, location.pathname.startsWith("/monitor") && "text-brand")}
                  >
                    Monitor
                    <ChevronRight className="h-3.5 w-3.5 text-white/25" />
                  </Link>
                </SheetClose>
              </div>

              {/* Docs sub-navigation — only shown when on the /docs route */}
              {isDocsRoute && (
                <div className="border-b border-white/8 px-2 py-3">
                  <p
                    className="site-subheader-font mb-2 px-3 text-[10px] font-semibold tracking-[0.14em] text-white/40
                      uppercase"
                  >
                    Documentation
                  </p>
                  {DOC_NAV.map((item) => {
                    if (item.isHeader) {
                      return (
                        <p
                          key={item.id}
                          className="site-subheader-font mt-4 mb-1 px-3 text-[10px] font-semibold tracking-[0.12em]
                            text-white/70 uppercase first:mt-1"
                        >
                          {item.title}
                        </p>
                      );
                    }

                    const isAvailable = Boolean(DOC_PAGES[item.slug]);
                    const isActive = activeDocSlug === item.slug;

                    if (!isAvailable) {
                      return (
                        <button
                          key={item.id}
                          type="button"
                          disabled
                          className={cn(mobileDocLink, "cursor-not-allowed text-white/20")}
                        >
                          {item.title}
                        </button>
                      );
                    }

                    return (
                      <SheetClose asChild key={item.id}>
                        <Link
                          to="/docs"
                          hash={item.slug}
                          className={cn(mobileDocLink, isActive ? "text-brand font-medium" : "text-white/55")}
                        >
                          {item.title}
                        </Link>
                      </SheetClose>
                    );
                  })}
                </div>
              )}

              {/* Social links */}
              <div className="border-b border-white/8 px-4 py-4">
                <p
                  className="site-subheader-font mb-3 text-[10px] font-semibold tracking-[0.14em] text-white/40
                    uppercase"
                >
                  Socials
                </p>
                <div className="flex items-center gap-1">
                  {SOCIAL_LINKS.map((link) => (
                    <SocialIconLink key={link.href} {...link} />
                  ))}
                </div>
              </div>

              {/* Spacer pushes CTA to the bottom */}
              <div className="flex-1" />

              {/* Dashboard CTA — prominent button at the bottom */}
              <div className="p-4">
                <SheetClose asChild>
                  <Link
                    to="/dashboard"
                    className="site-header-font flex h-12 w-full items-center justify-center rounded-lg border
                      border-white/22 bg-white/3 text-[11px] font-semibold tracking-[0.12em] text-white/86 uppercase
                      transition-colors duration-200 hover:bg-white hover:text-black active:bg-white/90"
                  >
                    Open Dashboard
                  </Link>
                </SheetClose>
              </div>
            </div>
          </SheetContent>
        </Sheet>
      </div>
    </nav>
  );
};
