import { cn } from "@/lib/utils";

import { WaitlistForm } from "./WaitlistForm";

/**
 * Early-access section anchored at `#early-access`.
 * Wraps the {@link WaitlistForm} in a card with a section header.
 */
export const EarlyAccess: React.FC = () => (
  <section id="early-access" className="relative scroll-mt-24 overflow-hidden py-14 lg:py-24">
    <div className="relative z-10 mx-auto max-w-3xl px-4 sm:px-6">
      <div
        className={cn(
          "bg-surface-0/50 rounded-2xl border border-white/15 p-6 shadow-2xl backdrop-blur-xl",
          "md:p-8 lg:p-12",
        )}
      >
        {/* Section header */}
        <div className="mb-8 text-center md:mb-10">
          <h2
            className="site-display-font mb-3 text-[clamp(1rem,0.98vw,1.24rem)] font-semibold tracking-[-0.01em]
              text-white md:mb-4"
          >
            Complete your application.
          </h2>
          <p className="site-body-font text-sm text-white/62 md:text-base">
            We're inviting a small group of developer teams to help shape the first version of Qualty.
          </p>
        </div>

        <WaitlistForm />
      </div>
    </div>
  </section>
);
