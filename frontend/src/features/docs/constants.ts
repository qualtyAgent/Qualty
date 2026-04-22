import { DocsNavItem, DocsPageContent } from "./types";

/** Ordered sidebar navigation items — section headers + page links. */
export const DOC_NAV: DocsNavItem[] = [
  { id: "what-is-qualty", title: "What is Qualty", slug: "what-is-qualty" },

  { id: "using-qualty", title: "USING QUALTY", slug: "using-qualty", isHeader: true },
  { id: "verification", title: "Verification", slug: "verification" },
  { id: "results", title: "Results", slug: "results" },
  { id: "accuracy", title: "Accuracy", slug: "accuracy" },
  { id: "qualty-monitor", title: "Qualty Monitor", slug: "qualty-monitor" },

  { id: "how-it-works", title: "HOW IT WORKS", slug: "how-it-works", isHeader: true },
  { id: "claims-extraction", title: "Claims Extraction", slug: "claims-extraction" },
  { id: "browser-agent", title: "Browser Agent", slug: "browser-agent" },
  { id: "features", title: "Features", slug: "features" },

  { id: "vision", title: "VISION", slug: "vision", isHeader: true },
  { id: "qualty-suite", title: "Qualty Suite", slug: "qualty-suite" },
  { id: "quality-assurance", title: "Quality Assurance", slug: "quality-assurance" },

  { id: "platform", title: "PLATFORM", slug: "platform", isHeader: true },
  { id: "qualty-beta", title: "Qualty Beta", slug: "qualty-beta" },
  { id: "qualty-token", title: "$QUALTY", slug: "qualty-token" },

  { id: "legal", title: "LEGAL", slug: "legal", isHeader: true },
  { id: "privacy", title: "Privacy Policy", slug: "privacy" },
];

/** Slug-to-page-content map — drives which pages are "available" in the sidebar. */
export const DOC_PAGES: Record<string, DocsPageContent> = {
  "what-is-qualty": {
    id: "what-is-qualty",
    title: "What is Qualty",
    description: "",
    body: "",
    sections: [],
  },
  verification: {
    id: "verification",
    title: "Verification",
    description: "How to start the verification process",
    body: "",
    sections: [],
  },
  results: {
    id: "results",
    title: "Results",
    description: "",
    body: "",
    sections: [],
  },
  accuracy: {
    id: "accuracy",
    title: "Accuracy",
    description: "",
    body: "",
    sections: [],
  },
  "claims-extraction": {
    id: "claims-extraction",
    title: "Claims Extraction",
    description: "",
    body: "",
    sections: [],
  },
  "browser-agent": {
    id: "browser-agent",
    title: "Browser Agent",
    description: "",
    body: "",
    sections: [],
  },
  features: {
    id: "features",
    title: "Features",
    description: "",
    body: "",
    sections: [],
  },
  "qualty-beta": {
    id: "qualty-beta",
    title: "Qualty Beta",
    description: "",
    body: "",
    sections: [],
  },
  "qualty-token": {
    id: "qualty-token",
    title: "$QUALTY",
    description: "Tokenomics and the $QUALTY token",
    body: "",
    sections: [],
  },
  "qualty-monitor": {
    id: "qualty-monitor",
    title: "Qualty Monitor",
    description: "",
    body: "",
    sections: [],
  },
  "qualty-suite": {
    id: "qualty-suite",
    title: "Qualty Suite",
    description: "",
    body: "",
    sections: [],
  },
  "quality-assurance": {
    id: "quality-assurance",
    title: "Quality Assurance",
    description: "",
    body: "",
    sections: [],
  },
  privacy: {
    id: "privacy",
    title: "Privacy Policy",
    description: "What data Qualty collects, how we use it, and what we don't touch.",
    body: "",
    sections: [],
  },
};
