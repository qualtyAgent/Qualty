import { Link } from "@tanstack/react-router";
import { ArrowRight } from "lucide-react";

import { Card } from "../../../components/ui/card";

/**
 * Dual-path audience selector CTA for the landing page hero.
 * Presents two entry points — Traders (live dashboard) and Developers
 * (waitlist for automated QA) — as a clean horizontal split card.
 * The Trader path gets subtle purple accent emphasis since it's the
 * live product; the Developer path stays neutral.
 */
export const AudienceSelector: React.FC = () => {
  return (
    <div className="w-full">
      {/* Eyebrow label above the card — ties the two panels together
          as a single conceptual CTA without cluttering the card itself */}
      <p className="site-body-font mb-4 text-xs tracking-[0.16em] text-white/40 uppercase">Choose your path</p>

      {/* Outer card container — uses the site-wide Card component border
          radius and styling, with overflow-hidden so inner panel hover
          backgrounds don't bleed past the rounded corners */}
      <Card className="overflow-hidden border-white/10 bg-[#0a0a0a]/90 shadow-[0_24px_64px_rgba(0,0,0,0.5)]">
        <div className="grid grid-cols-1 md:grid-cols-2">
          {/* ── Traders (primary emphasis) ──────────────────────────────
              Subtle purple background tint at rest signals "this is the
              live product." On hover the tint deepens and the CTA text
              brightens to full brand color. */}
          <Link
            to="/dashboard"
            className="group focus-visible:ring-brand/40 flex cursor-pointer flex-col border-b border-white/8
              bg-[rgba(156,72,226,0.05)] p-5 transition-all duration-200 hover:bg-[rgba(156,72,226,0.10)]
              focus-visible:ring-2 focus-visible:outline-none focus-visible:ring-inset md:border-r md:border-b-0 md:p-6"
          >
            <h3 className="site-header-font text-[15px] font-semibold tracking-[-0.01em] text-white">For Traders</h3>

            <p className="site-body-font mt-2.5 text-[13px] leading-relaxed text-white/50">
              Verify live products and see evidence&#8209;backed reports.
            </p>

            {/* CTA label — normal casing, brand-colored arrow that
                slides right on hover for a subtle micro-interaction */}
            <div className="mt-auto flex items-center gap-1.5 pt-5">
              <span
                className="site-body-font text-brand/80 group-hover:text-brand text-[13px] font-medium transition-colors
                  duration-150"
              >
                Open dashboard
              </span>
              <ArrowRight
                className="text-brand/50 group-hover:text-brand h-3.5 w-3.5 transition-all duration-150
                  group-hover:translate-x-0.5"
              />
            </div>
          </Link>

          {/* ── Developers (neutral) ───────────────────────────────────
              No accent color — just a subtle white bg shift on hover
              and slightly brighter text to signal interactivity. */}
          <Link
            to="/waitlist"
            className="group flex cursor-pointer flex-col p-5 transition-all duration-200 hover:bg-white/[0.03]
              focus-visible:ring-2 focus-visible:ring-white/25 focus-visible:outline-none focus-visible:ring-inset
              md:p-6"
          >
            <h3 className="site-header-font text-[15px] font-semibold tracking-[-0.01em] text-white">For Developers</h3>

            <p className="site-body-font mt-2.5 text-[13px] leading-relaxed text-white/50">
              Get developer access to automated Web3 QA.
            </p>

            {/* CTA label — neutral color, same arrow slide interaction */}
            <div className="mt-auto flex items-center gap-1.5 pt-5">
              <span
                className="site-body-font text-[13px] font-medium text-white/55 transition-colors duration-150
                  group-hover:text-white/80"
              >
                Get access
              </span>
              <ArrowRight
                className="h-3.5 w-3.5 text-white/35 transition-all duration-150 group-hover:translate-x-0.5
                  group-hover:text-white/65"
              />
            </div>
          </Link>
        </div>
      </Card>
    </div>
  );
};
