export interface Token {
  address: string;
  name: string;
  symbol: string;
  image: string;
  website: string;
  websites: { url: string; label: string }[];
  twitter?: string;
  telegram?: string;
  marketCap: number;
  liquidity: number;
  dexUrl: string;
}
