export type SiteMode = "app" | "coming-soon";

const SITE_MODES: SiteMode[] = ["app", "coming-soon"];

const rawSiteMode = import.meta.env.VITE_SITE_MODE;

export const siteMode: SiteMode = SITE_MODES.includes(rawSiteMode as SiteMode)
  ? (rawSiteMode as SiteMode)
  : "app";

export const isComingSoonMode = siteMode === "coming-soon";
