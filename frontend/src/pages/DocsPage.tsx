import { Menu } from "lucide-react";
import { useState, useEffect, useMemo, useCallback } from "react";

import { SiteTopNav } from "../components/navigation/SiteTopNav";
import { Button } from "../components/ui/button";
import { SidebarProvider } from "../components/ui/sidebar";
import { Sheet, SheetClose, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from "../components/ui/sheet";
import { SocialIconLink } from "../components/social/SocialIconLink";
import { SOCIAL_LINKS } from "../components/social/socialLinks";
import { Link } from "@tanstack/react-router";
import { DocsContentArea } from "../features/docs/components/DocsContentArea";
import { DocsSidebar } from "../features/docs/components/DocsSidebar";
import { DOC_NAV, DOC_PAGES } from "../features/docs/constants";
import { cn } from "../lib/utils";

/** Default doc page slug used when no URL hash matches a known page. */
const FALLBACK_PAGE_SLUG = "what-is-qualty";

/**
 * Documentation page with hash-based article navigation.
 *
 * Layout: {@link SiteTopNav}, mobile sheet nav (lg:hidden),
 * desktop {@link DocsSidebar}, and {@link DocsContentArea}.
 */
export const DocsPage: React.FC = () => {
  const [currentSlug, setCurrentSlug] = useState(FALLBACK_PAGE_SLUG);

  // Prevent rubber-band overscroll so the sticky sidebar doesn't bounce on macOS/iOS
  useEffect(() => {
    document.documentElement.classList.add("docs-no-overscroll");
    document.body.classList.add("docs-no-overscroll");

    return () => {
      document.documentElement.classList.remove("docs-no-overscroll");
      document.body.classList.remove("docs-no-overscroll");
    };
  }, []);

  useEffect(() => {
    const handleHashChange = (): void => {
      const hash = window.location.hash.replace("#", "");
      if (DOC_PAGES[hash]) {
        setCurrentSlug(hash);
      }
    };

    window.addEventListener("hashchange", handleHashChange);
    handleHashChange();

    return () => {
      window.removeEventListener("hashchange", handleHashChange);
    };
  }, []);

  const handleNavigate = useCallback((slug: string): void => {
    window.location.hash = slug;
    setCurrentSlug(slug);
    const prefersReducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    window.scrollTo({ top: 0, behavior: prefersReducedMotion ? "auto" : "smooth" });
  }, []);

  const currentPage = useMemo(() => DOC_PAGES[currentSlug] ?? DOC_PAGES[FALLBACK_PAGE_SLUG], [currentSlug]);

  return (
    <section className="min-h-screen bg-black text-white selection:bg-purple-500 selection:text-white">
      <a
        href="#docs-main"
        className="sr-only rounded bg-black px-3 py-2 text-sm text-white focus:not-sr-only focus:absolute focus:top-3
          focus:left-3 focus:z-50"
      >
        Skip to documentation content
      </a>

      <SiteTopNav />

      <div className="w-full pt-24 pb-0">
        <div className="border-b border-white/10 px-4 py-3 md:px-6 lg:hidden">
          <div className="flex items-center justify-between gap-4">
            <div className="min-w-0">
              <p className="site-subheader-font text-[10px] tracking-[0.14em] text-white/55 uppercase">Documentation</p>
              <p className="site-body-font truncate text-[13px] text-white/80">{currentPage.title}</p>
            </div>

            <Sheet>
              <SheetTrigger asChild>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  className="h-9 w-9 cursor-pointer border border-white/12 bg-black/20 text-white/80 hover:bg-white/10
                    hover:text-white focus-visible:ring-2 focus-visible:ring-purple-300/60"
                  aria-label="Open documentation navigation"
                >
                  <Menu className="h-4 w-4" />
                </Button>
              </SheetTrigger>

              <SheetContent
                side="left"
                className="gap-0 border-white/12 bg-black p-0 text-white sm:max-w-[320px]"
                showCloseButton
              >
                <SheetHeader className="border-b border-white/10 px-4 py-4">
                  <SheetTitle
                    className={cn(
                      "site-subheader-font text-[11px] font-semibold tracking-[0.14em]",
                      "text-white/75 uppercase",
                    )}
                  >
                    Documentation
                  </SheetTitle>
                </SheetHeader>

                <div className="custom-scrollbar min-h-0 flex-1 overflow-y-auto px-2 py-4">
                  {DOC_NAV.map((item) => {
                    if (item.isHeader) {
                      return (
                        <p
                          key={item.id}
                          className={cn(
                            "site-subheader-font mb-1.5 px-2 text-[10px] tracking-[0.12em]",
                            "font-semibold text-white/80 uppercase",
                            item.id === "using-qualty" ? "mt-1" : "mt-6",
                          )}
                        >
                          {item.title}
                        </p>
                      );
                    }

                    const isAvailable = Boolean(DOC_PAGES[item.slug]);
                    const isActive = currentSlug === item.slug;

                    const navButton = (
                      <button
                        type="button"
                        aria-current={isActive ? "page" : undefined}
                        disabled={!isAvailable}
                        onClick={() => {
                          if (isAvailable) handleNavigate(item.slug);
                        }}
                        className={cn(
                          "site-body-font mb-0.5 flex w-full cursor-pointer items-center justify-start rounded-md",
                          "px-2 py-2 text-left text-[14px] leading-[1.24] font-normal transition-colors",
                          "focus-visible:ring-2 focus-visible:ring-purple-300/60",
                          isActive && "bg-purple-500/12 text-purple-200",
                          !isActive && isAvailable && "text-white/62 hover:bg-white/7 hover:text-white/85",
                          !isAvailable && "cursor-not-allowed text-white/28 hover:bg-transparent hover:text-white/28",
                          item.id === "what-is-qualty" && "mb-7",
                        )}
                      >
                        {item.title}
                      </button>
                    );

                    if (!isAvailable) {
                      return <div key={item.id}>{navButton}</div>;
                    }

                    return (
                      <SheetClose asChild key={item.id}>
                        {navButton}
                      </SheetClose>
                    );
                  })}
                </div>
              </SheetContent>
            </Sheet>
          </div>
        </div>

        <SidebarProvider className="mx-auto min-h-0 w-full max-w-7xl items-start px-6">
          <DocsSidebar currentSlug={currentSlug} onNavigate={handleNavigate} />
          <main id="docs-main" className="min-w-0 flex-1">
            <DocsContentArea page={currentPage} onNavigate={handleNavigate} />
          </main>
        </SidebarProvider>
      </div>

      <footer className="border-t border-white/12 px-6 py-8">
        <div
          className="mx-auto flex w-full max-w-7xl flex-col items-center justify-between gap-4 text-sm tracking-widest
            text-white/45 uppercase md:flex-row"
        >
          <span>Qualty</span>

          <div className="flex items-center gap-7">
            <Link to="/" className="hover:text-purple-300">
              Home
            </Link>
            {SOCIAL_LINKS.map((link) => (
              <SocialIconLink key={link.href} {...link} />
            ))}
          </div>
        </div>
      </footer>
    </section>
  );
};
