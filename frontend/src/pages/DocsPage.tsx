import { ChevronDown } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";

import { SidebarProvider } from "../components/ui/sidebar";
import { DocsContentArea } from "../features/docs/components/DocsContentArea";
import { DocsSidebar } from "../features/docs/components/DocsSidebar";
import { DOC_NAV, DOC_PAGES } from "../features/docs/constants";
import { cn } from "../lib/utils";

/** Default doc page slug used when no URL hash matches a known page. */
const FALLBACK_PAGE_SLUG = "what-is-qualty";

/** Shared styles for mobile doc nav links. */
const mobileDocNavLink = cn(
  "site-body-font flex w-full items-center rounded-md px-3 py-2.5",
  "text-[14px] leading-snug transition-colors duration-150 active:bg-white/5",
);

/**
 * Documentation page with hash-based article navigation.
 *
 * Layout: {@link SiteTopNav} (includes the mobile hamburger), desktop {@link DocsSidebar},
 * and {@link DocsContentArea}. On mobile, a dropdown overlay replaces the sticky sidebar
 * so users can navigate between doc sections without opening the hamburger menu.
 */
export const DocsPage: React.FC = () => {
  const [currentSlug, setCurrentSlug] = useState(FALLBACK_PAGE_SLUG);
  /* Controls the mobile docs navigation overlay */
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  /* Prevent rubber-band overscroll so the sticky sidebar doesn't bounce on macOS/iOS */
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
    /* Close the mobile nav after selection */
    setMobileNavOpen(false);
    const prefersReducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    window.scrollTo({ top: 0, behavior: prefersReducedMotion ? "auto" : "smooth" });
  }, []);

  const currentPage = useMemo(() => DOC_PAGES[currentSlug] ?? DOC_PAGES[FALLBACK_PAGE_SLUG], [currentSlug]);

  return (
    <section className="min-h-screen bg-[#050505] text-white selection:bg-purple-500 selection:text-white">
      <a
        href="#docs-main"
        className="sr-only rounded bg-[#111111] px-3 py-2 text-sm text-white focus:not-sr-only focus:absolute
          focus:top-3 focus:left-3 focus:z-50"
      >
        Skip to documentation content
      </a>

      <div className="w-full pt-24 pb-0">
        {/* ── Mobile docs navigation (below lg breakpoint) ────────── */}
        <div className="relative border-b border-white/10 lg:hidden">
          {/* Tap to toggle the navigation overlay */}
          <button
            type="button"
            onClick={() => setMobileNavOpen((prev) => !prev)}
            className="flex w-full items-center justify-between px-4 py-3.5 active:bg-white/[0.03] md:px-6"
          >
            <div className="min-w-0 text-left">
              <p className="site-subheader-font text-[10px] tracking-[0.14em] text-white/45 uppercase">Documentation</p>
              <p className="site-body-font truncate text-[14px] text-white/85">{currentPage.title}</p>
            </div>
            <ChevronDown
              className={cn(
                "ml-3 h-4 w-4 shrink-0 text-white/40 transition-transform duration-200",
                mobileNavOpen && "rotate-180",
              )}
            />
          </button>

          {/* Navigation overlay — slides down below the toggle button.
              Uses a fixed-position wrapper so the backdrop covers the full
              viewport while the panel itself scrolls independently. */}
          {mobileNavOpen && (
            <div className="fixed inset-0 top-0 z-30">
              {/* Backdrop — covers the viewport behind the panel, closes nav on tap */}
              <button
                type="button"
                aria-label="Close navigation"
                onClick={() => setMobileNavOpen(false)}
                className="absolute inset-0 bg-black/40"
              />

              {/* Navigation panel — positioned below the navbar + toggle bar.
                  Uses top padding matching navbar height (76px) + toggle bar (~52px). */}
              <div
                className="animate-in fade-in slide-in-from-top-2 relative mt-[128px] max-h-[60vh] overflow-y-auto
                  border-b border-white/10 bg-[#0a0a0a] px-2 py-3 duration-200"
              >
                {DOC_NAV.map((item) => {
                  if (item.isHeader) {
                    return (
                      <p
                        key={item.id}
                        className="site-subheader-font mt-4 mb-1 px-3 text-[10px] font-semibold tracking-[0.12em]
                          text-white/65 uppercase first:mt-1"
                      >
                        {item.title}
                      </p>
                    );
                  }

                  const isAvailable = Boolean(DOC_PAGES[item.slug]);
                  const isActive = currentSlug === item.slug;

                  if (!isAvailable) {
                    return (
                      <button
                        key={item.id}
                        type="button"
                        disabled
                        className={cn(mobileDocNavLink, "cursor-not-allowed text-white/20")}
                      >
                        {item.title}
                      </button>
                    );
                  }

                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => handleNavigate(item.slug)}
                      className={cn(mobileDocNavLink, isActive ? "text-brand bg-brand/8 font-medium" : "text-white/55")}
                    >
                      {item.title}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        <SidebarProvider className="mx-auto min-h-0 w-full max-w-7xl items-start px-6">
          <DocsSidebar currentSlug={currentSlug} onNavigate={handleNavigate} />
          <main id="docs-main" className="min-w-0 flex-1">
            <DocsContentArea page={currentPage} onNavigate={handleNavigate} />
          </main>
        </SidebarProvider>
      </div>
    </section>
  );
};
