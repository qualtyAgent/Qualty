import { Link } from "@tanstack/react-router";
import { ArrowRight } from "lucide-react";

interface UseCase {
  title: string;
  problem: string;
  agentOutcome: string;
  comingSoon?: boolean;
  /** When true, renders a "Get Developer Access" link below the agent outcome. */
  showAccessLink?: boolean;
}

const USE_CASES: UseCase[] = [
  {
    title: "Project Verification",
    problem: "Detect whether a project actually works — not just what it claims.",
    agentOutcome: "Flags fake utility, broken features, and larp signals instantly.",
  },
  {
    title: "Qualty Monitor",
    problem:
      "Continuously scan newly launched utility tokens, store their " +
      "verification receipts, and refresh results over time as projects evolve.",
    agentOutcome:
      "Live stream of scanned tokens with stored receipts, updated claim " +
      'statuses, and faster "instant" results for previously indexed projects.',
    comingSoon: true,
  },
  {
    title: "Qualty for Developers",
    problem:
      "Re-test critical product workflows on a schedule to provide " +
      "continuous QA for builders and detect regressions in live systems.",
    agentOutcome:
      "Ongoing verification history, regression alerts, and " +
      "evidence-backed reports showing what changed and what broke.",
    comingSoon: true,
    showAccessLink: true,
  },
];

const SECTION_CLASS =
  "mx-auto mt-8 w-full max-w-7xl px-4 pb-20 sm:px-6 md:mt-10 md:px-8 md:pb-24 " + "lg:mt-12 lg:pb-28";

const HEADING_CLASS = [
  "site-display-font text-[clamp(1.65rem,2.25vw,2.75rem)] leading-[1.12] font-semibold",
  "tracking-[-0.01em] text-white",
].join(" ");

const SUBHEADING_CLASS =
  "site-body-font mt-6 max-w-[760px] text-[clamp(1rem,0.94vw,1.18rem)] leading-[1.55] " + "font-medium text-white/62";

/** Three-column section describing concrete problems solved by the browser agent. */
export const ProblemsSolved: React.FC = () => {
  return (
    <section className={SECTION_CLASS}>
      <div className="max-w-[900px]">
        <h2 className={HEADING_CLASS}>Use Cases</h2>
        <h3 className={SUBHEADING_CLASS}>Where Qualty replaces manual checks with autonomous verification.</h3>
      </div>

      <div className="mt-8 grid gap-4 md:mt-10 md:grid-cols-2 xl:grid-cols-3">
        {USE_CASES.map((useCase, index) => (
          <article
            key={useCase.title}
            className={`flex h-full min-h-[330px] flex-col rounded-2xl border bg-[#111111]/55 p-5
            shadow-[0_20px_56px_rgba(0,0,0,0.5)] md:p-6 xl:min-h-[340px] ${
            useCase.comingSoon ? "border-white/10 opacity-80" : "border-white/18" }`}
          >
            <div className="flex items-center justify-between gap-3">
              <p className="site-body-font text-[10px] tracking-[0.2em] text-white/45 uppercase">
                Use case 0{index + 1}
              </p>
              <span
                className={`site-body-font rounded-full border px-2.5 py-1 text-[10px] tracking-[0.14em] uppercase ${
                useCase.comingSoon
                    ? "border-white/20 bg-white/6 text-white/65"
                    : "border-emerald-300/30 bg-emerald-300/10 text-emerald-200/90"
                }`}
              >
                {useCase.comingSoon ? "Coming soon" : "Active"}
              </span>
            </div>

            <h3
              className="site-header-font mt-3 min-h-[2.8rem] text-[1.1rem] leading-tight font-semibold
                tracking-[-0.01em] text-white"
            >
              {useCase.title}
            </h3>

            <p className="site-body-font mt-3 min-h-22 text-sm leading-relaxed text-white/58">{useCase.problem}</p>

            <div className="mt-auto grid min-h-[6.8rem] content-start border-t border-white/10 pt-4">
              <p className="site-body-font text-sm leading-relaxed text-white/75">
                <span className="font-semibold text-white/92">Agent output:</span> {useCase.agentOutcome}
              </p>

              {useCase.showAccessLink ? (
                <Link
                  to="/waitlist"
                  className="site-header-font mt-4 inline-flex w-fit items-center gap-2 text-[11px] font-semibold
                    tracking-[0.12em] text-white/84 uppercase transition-colors duration-200 hover:text-white
                    focus-visible:ring-2 focus-visible:ring-white/30 focus-visible:outline-none"
                >
                  Get Developer Access
                  <ArrowRight className="h-3.5 w-3.5" />
                </Link>
              ) : null}
            </div>
          </article>
        ))}
      </div>
    </section>
  );
};
