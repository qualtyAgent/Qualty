/** Single entry in the docs sidebar navigation — either a clickable page link or a section header. */
export interface DocsNavItem {
  id: string;
  title: string;
  /** URL hash fragment used to identify and navigate to this page. */
  slug: string;
  children?: DocsNavItem[];
  /** When `true`, this item renders as a non-clickable section header instead of a link. */
  isHeader?: boolean;
}

/** Named section within a documentation page (used for in-page anchors). */
export interface DocsSection {
  id: string;
  title: string;
}

/** Full content definition for a single documentation page. */
export interface DocsPageContent {
  id: string;
  title: string;
  description: string;
  /** Raw markdown/HTML body content (currently unused — content is in React components). */
  body: string;
  /** In-page sections for anchor navigation. */
  sections: DocsSection[];
}
