export interface SocialLinkConfig {
  href: string;
  label: string;
  iconSrc: string;
  iconClassName: string;
}

export const SOCIAL_LINKS: SocialLinkConfig[] = [
  {
    href: "https://x.com/qualty_agent",
    label: "X (Twitter)",
    iconSrc: "/icons/x.svg",
    iconClassName: "h-[14px] w-[14px]",
  },
];
