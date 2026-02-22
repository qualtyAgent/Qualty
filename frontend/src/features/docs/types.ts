export interface DocsNavItem {
  id: string;
  title: string;
  slug: string;
  children?: DocsNavItem[];
  isHeader?: boolean;
}

export interface DocsSection {
  id: string;
  title: string;
}

export interface DocsPageContent {
  id: string;
  title: string;
  description: string;
  body: string;
  sections: DocsSection[];
}
