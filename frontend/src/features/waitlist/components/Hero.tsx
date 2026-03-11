import { HeroEmailForm } from "./HeroEmailForm";

/**
 * Hero section — centered layout with headline, body copy,
 * and an email input that scrolls to the early-access form.
 */
export const Hero: React.FC = () => (
  <section className="relative flex min-h-[calc(100vh-5rem)] flex-col justify-center overflow-hidden pt-24 lg:pt-32">
    {/* Blurred purple spotlight */}
    <div
      className="bg-brand/8 pointer-events-none absolute top-0 left-[60%] h-[400px] w-[800px] -translate-x-1/2
        rounded-full blur-[120px]"
    />

    <div className="relative z-10 mx-auto w-full max-w-7xl px-4 sm:px-6 md:px-8">
      <div className="max-w-4xl">
        {/* Headline */}
        <h1
          className="site-display-font mb-6 text-[clamp(1.75rem,4.6vw,3.6rem)] leading-[1.08] font-semibold
            tracking-[-0.02em] text-white"
        >
          <span className="block sm:whitespace-nowrap">Automated QA</span>
          <span className="text-brand block sm:whitespace-nowrap">for Web3 Applications</span>
        </h1>

        {/* Body copy */}
        <p className="site-body-font mb-5 max-w-2xl text-base leading-relaxed text-white/62 md:text-lg">
          <strong className="font-medium text-white">{"Qualty will perform full product QA adapted for Web3. "}</strong>
          Agents simulate real users interacting with your application — connecting wallets, executing transactions, and
          verifying critical product flows automatically.
        </p>
        <p className="site-body-font mb-8 max-w-2xl text-base leading-relaxed text-white/62 md:text-lg">
          Apply for developer access and early benefits.
        </p>

        <HeroEmailForm />
      </div>
    </div>
  </section>
);
