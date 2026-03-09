import { Link, useLocation, useMatchRoute } from "@tanstack/react-router";
import { Menu } from "lucide-react";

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
  "focus-visible:ring-white/40 focus-visible:ring-offset-2 focus-visible:ring-offset-black sm:px-5 sm:text-[11px]";

const mobileMenuItemClass =
  "site-header-font rounded-md px-1 py-2 text-left text-sm tracking-[0.14em] " +
  "text-white/72 uppercase transition-colors duration-200 hover:text-white focus-visible:outline-none " +
  "focus-visible:ring-2 focus-visible:ring-purple-300/60";

/** Fixed top navigation bar with logo, section links, social icons, and CTA button. */
export const SiteTopNav: React.FC = () => {
  const location = useLocation();
  const matchRoute = useMatchRoute();
  const isDocsRoute = Boolean(matchRoute({ to: "/docs" }));
  const activeDocSlug = location.hash.replace("#", "");

  return (
    <nav
      className="bg-surface-0 fixed top-(--banner-h,0px) left-0 z-40 w-full border-b border-white/12 transition-[top]
        duration-200"
    >
      <div className="mx-auto flex h-19 w-full max-w-7xl items-center justify-between px-4 sm:px-6 md:px-8">
        {/* Logo links back to the landing page for easy navigation. */}
        <Link to="/">
          <img src="/images/navbar-logo.png" alt="Qualty logo" className="h-7 w-auto object-contain sm:h-8" />
        </Link>

        <div className="hidden items-center gap-2 sm:flex sm:gap-3 md:gap-4">
          {/* TanStack Router applies activeProps/inactiveProps based on the current route. */}
          <Link
            to="/"
            activeOptions={{ exact: true }}
            activeProps={{ className: cn(navItemClass, "hidden text-brand hover:text-brand sm:block") }}
            inactiveProps={{ className: cn(navItemClass, "hidden sm:block") }}
          >
            Home
          </Link>

          <Link
            to="/docs"
            activeProps={{ className: cn(navItemClass, "hidden text-brand hover:text-brand sm:block") }}
            inactiveProps={{ className: cn(navItemClass, "hidden sm:block") }}
          >
            Docs
          </Link>

          {SOCIAL_LINKS.map((link) => (
            <SocialIconLink key={link.href} {...link} className="hidden sm:inline-flex" />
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

        <Sheet>
          <SheetTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              className="h-9 w-9 cursor-pointer border border-white/12 bg-[#111111]/20 text-white/84 hover:bg-white/10
                hover:text-white focus-visible:ring-2 focus-visible:ring-purple-300/60 sm:hidden"
              aria-label="Open site menu"
            >
              <Menu className="h-4 w-4" />
            </Button>
          </SheetTrigger>

          <SheetContent
            side="left"
            className="gap-0 border-white/12 bg-[#111111] p-0 text-white data-[state=closed]:duration-150
              data-[state=open]:duration-300 sm:max-w-[320px]"
            showCloseButton
          >
            <SheetHeader className="border-b border-white/10 px-4 py-4">
              <SheetTitle
                className={cn("site-subheader-font text-sm font-semibold tracking-[0.14em]", "text-white/75 uppercase")}
              >
                Menu
              </SheetTitle>
            </SheetHeader>

            <div className="custom-scrollbar min-h-0 flex-1 space-y-5 overflow-y-auto px-3 py-4">
              <div className="space-y-2">
                <p className="site-subheader-font px-1 text-xs tracking-[0.12em] text-white/62 uppercase">Navigate</p>

                <div className="flex flex-col items-start gap-1.5">
                  <SheetClose asChild>
                    <Link
                      to="/"
                      activeOptions={{ exact: true }}
                      activeProps={{ className: cn(mobileMenuItemClass, "text-brand hover:text-brand") }}
                      inactiveProps={{ className: mobileMenuItemClass }}
                    >
                      Home
                    </Link>
                  </SheetClose>

                  <SheetClose asChild>
                    <Link
                      to="/docs"
                      activeProps={{ className: cn(mobileMenuItemClass, "text-brand hover:text-brand") }}
                      inactiveProps={{ className: mobileMenuItemClass }}
                    >
                      Docs
                    </Link>
                  </SheetClose>

                  <SheetClose asChild>
                    <Link
                      to="/dashboard"
                      activeProps={{ className: cn(mobileMenuItemClass, "text-brand hover:text-brand") }}
                      inactiveProps={{ className: mobileMenuItemClass }}
                    >
                      Dashboard
                    </Link>
                  </SheetClose>
                </div>
              </div>

              {isDocsRoute ? (
                <div className="space-y-2">
                  <p className="site-subheader-font px-1 text-xs tracking-[0.12em] text-white/62 uppercase">
                    Documentation
                  </p>

                  <div className="flex flex-col items-start gap-1.5">
                    {DOC_NAV.map((item) => {
                      if (item.isHeader) {
                        return (
                          <p
                            key={item.id}
                            className={cn(
                              "site-subheader-font px-1 pt-2 text-xs",
                              "tracking-[0.12em] text-white/82 uppercase",
                            )}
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
                            className={cn(mobileMenuItemClass, "cursor-not-allowed text-white/30 hover:bg-transparent")}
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
                            className={cn(mobileMenuItemClass, isActive && "text-brand hover:text-brand")}
                          >
                            {item.title}
                          </Link>
                        </SheetClose>
                      );
                    })}
                  </div>
                </div>
              ) : null}

              <div className="space-y-2">
                <p className="site-subheader-font px-1 text-xs tracking-[0.12em] text-white/62 uppercase">Socials</p>
                <div className="flex items-center gap-1 px-0.5">
                  {SOCIAL_LINKS.map((link) => (
                    <SocialIconLink key={link.href} {...link} />
                  ))}
                </div>
              </div>
            </div>
          </SheetContent>
        </Sheet>
      </div>
    </nav>
  );
};
