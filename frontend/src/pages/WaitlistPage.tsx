import { EarlyAccess } from "../features/waitlist/components/EarlyAccess";
import { Hero } from "../features/waitlist/components/Hero";
import { HowItWorks } from "../features/waitlist/components/HowItWorks";
import { Problem } from "../features/waitlist/components/Problem";
import { Solution } from "../features/waitlist/components/Solution";

/**
 * Waitlist page — composes sections in order:
 * Hero → Problem → Solution → HowItWorks → EarlyAccess
 */
export const WaitlistPage: React.FC = () => (
  <section className="bg-surface-0 min-h-screen overflow-x-clip text-white">
    <Hero />
    <Problem />
    <Solution />
    <HowItWorks />
    <div className="border-t border-white/12" />
    <EarlyAccess />
  </section>
);
