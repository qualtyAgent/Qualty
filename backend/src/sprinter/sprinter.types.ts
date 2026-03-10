/** Data extracted from a single crawled page, passed to each check function. */
export interface PageData {
  /** All visible text on the page (innerText). */
  innerText: string;
  /** Full HTML source (includes hidden elements, data attributes, etc.). */
  html: string;
  /** The URL of the page this data was extracted from. */
  url: string;
}
