/** Shared site footer with copyright and legal links. */
export const SiteFooter: React.FC = () => {
  return (
    <footer className="mt-auto border-t border-white/15 px-6 py-8">
      <div
        className="mx-auto flex w-full max-w-7xl flex-col items-center justify-between gap-4 text-sm tracking-widest
          text-white/45 uppercase md:flex-row"
      >
        <span>&copy; 2026 Qualty. All rights reserved.</span>
        <div className="flex items-center gap-8">
          <a
            href="/docs#privacy"
            className="rounded-sm transition-colors hover:text-white/82 focus-visible:outline-none
              focus-visible:ring-2 focus-visible:ring-white/35 focus-visible:ring-offset-2
              focus-visible:ring-offset-black"
          >
            Privacy
          </a>
          <a
            href="/docs#terms"
            className="rounded-sm transition-colors hover:text-white/82 focus-visible:outline-none
              focus-visible:ring-2 focus-visible:ring-white/35 focus-visible:ring-offset-2
              focus-visible:ring-offset-black"
          >
            Terms
          </a>
        </div>
      </div>
    </footer>
  );
};
