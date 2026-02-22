export interface TokenWebsite {
  url: string;
  label: string;
}

export interface Token {
  // Core identity
  address: string;
  name: string;
  symbol: string;

  // Metadata
  image?: string;
  marketCap: number;
  liquidity: number;
  dexUrl?: string;

  // Websites
  website?: string;
  websites: TokenWebsite[];

  // Socials
  twitter?: string;
  telegram?: string;
}

