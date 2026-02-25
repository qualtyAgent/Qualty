import type { SocialLinkConfig } from "./socialLinks";

/** Renders a single social media icon as an external link with hover effect. */
export const SocialIconLink: React.FC<SocialLinkConfig> = ({ href, label, iconSrc, iconClassName }) => (
  <a
    href={href}
    target="_blank"
    rel="noopener noreferrer"
    aria-label={label}
    className="group inline-flex h-11 w-11 items-center justify-center rounded-sm transition-opacity duration-200
      focus-visible:outline-none
      focus-visible:ring-2 focus-visible:ring-white/35 focus-visible:ring-offset-2 focus-visible:ring-offset-black"
  >
    <img
      src={iconSrc}
      alt=""
      aria-hidden="true"
      className={`${iconClassName} opacity-78 brightness-0 invert transition-opacity duration-200
        group-hover:opacity-100 group-focus-visible:opacity-100`}
    />
  </a>
);
