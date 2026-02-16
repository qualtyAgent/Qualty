export interface TokenWebsite {
  url: string;
  label: string;
}

export interface Token {
  address: string;
  name: string;
  symbol: string;
  image: string;
  website: string;
  websites: TokenWebsite[];
  twitter?: string;
  telegram?: string;
  marketCap: number;
  liquidity: number;
  dexUrl: string;
}

export interface Tier1Result {
  passed: boolean;
  domainType?: string;
  reason?: string;
}
