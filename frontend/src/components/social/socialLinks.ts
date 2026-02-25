/** Configuration for a single social media icon link in the navbar. */
export interface SocialLinkConfig {
  /** Full URL to the social profile. */
  href: string;
  /** Accessible label for screen readers, e.g. `"X (Twitter)"`. */
  label: string;
  /** Path to the icon asset, e.g. `"/icons/x.svg"`. */
  iconSrc: string;
  /** Tailwind size classes for the icon image. */
  iconClassName: string;
}

/** All social links displayed in the site navbar. */
export const SOCIAL_LINKS: SocialLinkConfig[] = [
  {
    href: "https://x.com/qualty_agent",
    label: "X (Twitter)",
    iconSrc: "/icons/x.svg",
    iconClassName: "h-3 w-3",
  },
  {
    href: "https://discord.gg/qualty",
    label: "Discord",
    iconSrc: "/icons/discord.svg",
    iconClassName: "h-3.5 w-3.5",
  },
];
