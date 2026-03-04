import { cn } from "../../lib/utils";
import type { SocialLinkConfig } from "./socialLinks";

interface SocialIconLinkProps extends SocialLinkConfig {
  className?: string;
}

/** Renders a single social media icon as an external link with hover effect. */
export const SocialIconLink: React.FC<SocialIconLinkProps> = ({ href, label, iconSrc, iconClassName, className }) => (
  <a
    href={href}
    target="_blank"
    rel="noopener noreferrer"
    aria-label={label}
    className={cn(
      "group inline-flex items-center justify-center rounded-sm p-2 transition-opacity duration-200",
      "focus-visible:ring-2 focus-visible:ring-white/35 focus-visible:outline-none",
      "focus-visible:ring-offset-2 focus-visible:ring-offset-black",
      className,
    )}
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
