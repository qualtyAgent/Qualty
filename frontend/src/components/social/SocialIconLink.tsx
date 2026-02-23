import type { SocialLinkConfig } from "./socialLinks";

/** Renders a single social media icon as an external link with hover effect. */
export const SocialIconLink: React.FC<SocialLinkConfig> = ({ href, label, iconSrc, iconClassName }) => (
  <a href={href} target="_blank" rel="noopener noreferrer" aria-label={label} className="group p-1">
    <img
      src={iconSrc}
      alt=""
      aria-hidden="true"
      className={`${iconClassName} opacity-80 brightness-0 invert group-hover:opacity-100`}
    />
  </a>
);
