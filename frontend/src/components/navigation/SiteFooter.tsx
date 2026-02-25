import { Link } from "@tanstack/react-router";

import { SocialIconLink } from "../social/SocialIconLink";
import { SOCIAL_LINKS } from "../social/socialLinks";

/** Shared site footer used across the website. */
export const SiteFooter: React.FC = () => {
  return (
    <footer className="border-t border-white/12 px-6 py-4 md:py-5">
      <div
        className="mx-auto flex w-full max-w-5xl flex-col items-center justify-between gap-4 text-sm tracking-widest
          text-white/45 uppercase md:flex-row"
      >
        <span>Qualty</span>

        <div className="flex items-center gap-4">
          <Link to="/" className="hover:text-purple-300">
            Home
          </Link>
          <Link to="/docs" className="hover:text-purple-300">
            Docs
          </Link>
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
