import { Link } from "@tanstack/react-router";

import { SocialIconLink } from "../social/SocialIconLink";
import { SOCIAL_LINKS } from "../social/socialLinks";

/** Shared site footer used across the website. */
export const SiteFooter: React.FC = () => {
  return (
    <footer className="border-t border-white/12">
      <div
        className="mx-auto flex w-full max-w-7xl flex-col items-center justify-between gap-4 px-4 py-4 text-sm
          tracking-widest text-white/45 uppercase sm:px-6 md:flex-row md:px-8 md:py-5"
      >
        <span>Qualty</span>

        <div className="flex flex-col items-center gap-3 sm:flex-row sm:gap-4">
          <div className="flex items-center gap-3 text-xs sm:gap-4 sm:text-sm">
            <Link to="/" className="hover:text-purple-300">
              Home
            </Link>
            <Link to="/waitlist" className="whitespace-nowrap hover:text-purple-300">
              Developer Access
            </Link>
            <Link to="/docs" className="hover:text-purple-300">
              Docs
            </Link>
          </div>
          <div className="flex items-center gap-2">
            {SOCIAL_LINKS.map((link) => (
              <SocialIconLink key={link.href} {...link} />
            ))}
          </div>
        </div>
      </div>
    </footer>
  );
};
