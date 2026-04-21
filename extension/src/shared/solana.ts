/**
 * Solana mint-address helpers.
 *
 * Mints are base58 encodings of a 32-byte public key — 32 to 44 characters long,
 * alphabet excludes `0`, `O`, `I`, and `l`. Token-list tools universally match
 * against this pattern so adapters can safely use it for DOM fallback scans.
 */

const BASE58_RE = /[1-9A-HJ-NP-Za-km-z]{32,44}/;
/** Anchored variant for validating a single known string. */
const BASE58_EXACT_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

/**
 * Returns true if `value` looks like a valid Solana mint address.
 *
 * Pure character-class + length check — this doesn't verify the address is on-chain,
 * just that it could plausibly be one. Used to reject obvious junk before we make
 * a public API request.
 */
export const isValidMint = (value: string | null | undefined): value is string => {
  if (!value) return false;
  return BASE58_EXACT_RE.test(value);
};

/**
 * Extract the first base58-looking substring that passes `isValidMint`.
 *
 * Used by adapters as a fallback when the mint isn't in the URL — e.g. DexScreener,
 * where the URL contains the pair address and the mint lives on a copy button.
 */
export const findMintInText = (text: string): string | null => {
  const match = text.match(BASE58_RE);
  return match && isValidMint(match[0]) ? match[0] : null;
};

/**
 * Walk `root` looking for an element whose attributes or text contain a valid mint.
 *
 * Checks `data-clipboard-text`, `data-address`, `data-ca`, `aria-label`, and the
 * trimmed `textContent` of each element. Returns the first hit; `null` if none.
 * This is O(n) in the number of elements but only called on SPA route change.
 */
export const findMintInDom = (root: ParentNode): string | null => {
  const attrsToCheck = ["data-clipboard-text", "data-address", "data-ca", "data-token", "aria-label"];
  const elements = root.querySelectorAll<HTMLElement>("[data-clipboard-text], [data-address], [data-ca], [data-token]");
  for (const el of elements) {
    for (const attr of attrsToCheck) {
      const value = el.getAttribute(attr);
      if (value && isValidMint(value.trim())) return value.trim();
    }
  }
  // Last resort: scan the textContent of anything tagged "address" in its label.
  const labelled = root.querySelectorAll<HTMLElement>("[aria-label*='address' i], [title*='address' i]");
  for (const el of labelled) {
    const inAttr = el.getAttribute("aria-label") ?? el.getAttribute("title") ?? "";
    const mintFromAttr = findMintInText(inAttr);
    if (mintFromAttr) return mintFromAttr;
    const inText = el.textContent?.trim() ?? "";
    const mintFromText = findMintInText(inText);
    if (mintFromText) return mintFromText;
  }
  return null;
};
