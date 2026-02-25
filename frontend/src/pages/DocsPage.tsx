import { useState, useEffect, useMemo, useCallback } from "react";

import { SiteFooter } from "../components/navigation/SiteFooter";
import { SidebarProvider } from "../components/ui/sidebar";
import { DocsContentArea } from "../features/docs/components/DocsContentArea";
import { DocsSidebar } from "../features/docs/components/DocsSidebar";
import { DOC_PAGES } from "../features/docs/constants";

/** Default doc page slug used when no URL hash matches a known page. */
const FALLBACK_PAGE_SLUG = "what-is-qualty";

/**
 * Documentation page with hash-based article navigation.
 *
 * Layout: {@link SiteTopNav} (includes the mobile hamburger), desktop {@link DocsSidebar},
 * and {@link DocsContentArea}.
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
    <section className="min-h-screen bg-[#050505] text-white selection:bg-purple-500 selection:text-white">
      <a
        href="#docs-main"
        className="sr-only rounded bg-[#111111] px-3 py-2 text-sm text-white focus:not-sr-only focus:absolute
          focus:top-3
          focus:left-3 focus:z-50"
      >
        Skip to documentation content
      </a>

      <div className="w-full pt-24 pb-0">
        <div className="border-b border-white/10 px-4 py-3 md:px-6 lg:hidden">
          <div className="min-w-0">
            <p className="site-subheader-font text-[10px] tracking-[0.14em] text-white/55 uppercase">Documentation</p>
            <p className="site-body-font truncate text-[13px] text-white/80">{currentPage.title}</p>
          </div>
        </div>

        <SidebarProvider className="mx-auto min-h-0 w-full max-w-7xl items-start px-6">
          <DocsSidebar currentSlug={currentSlug} onNavigate={handleNavigate} />
          <main id="docs-main" className="min-w-0 flex-1">
            <DocsContentArea page={currentPage} onNavigate={handleNavigate} />
          </main>
        </SidebarProvider>
      </div>

      <SiteFooter />
    </section>
  );
};
