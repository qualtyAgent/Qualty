import { Inject, Injectable } from '@nestjs/common';

import { LogFn } from '../types/common';
import { Token } from '../types/token';
import { runTier1, Tier1Result } from '../utils/domain';
import { extractDisplayHandle, isTwitterUrl } from '../utils/twitter';
import { TokenMetadataService } from './token-metadata.service';
import { TwitterAgentService } from './twitter-agent/twitter-agent.service';

interface CheckResult {
  token?: Token;
  tier1: Tier1Result | null;
  twitter: unknown;
  error?: string;
}

@Injectable()
export class TokenCheckService {
  constructor(
    @Inject(TokenMetadataService) private readonly tokenMetadataService: TokenMetadataService,
    @Inject(TwitterAgentService) private readonly twitterAgentService: TwitterAgentService,
  ) {}

  async checkAddress(address: string, sendLog: LogFn): Promise<CheckResult> {
    if (isTwitterUrl(address)) {
      const handle = extractDisplayHandle(address);
      sendLog(`Detected X link — extracting claims for ${handle}`);

      const twitterAnalysis = await this.twitterAgentService.analyze(address, sendLog);
      const stubToken: Token = {
        address: handle,
        name: handle,
        symbol: handle.replace('@', ''),
        image: '',
        website: '',
        websites: [],
        twitter: address.startsWith('http') ? address : `https://x.com/${handle.replace('@', '')}`,
        telegram: '',
        marketCap: 0,
        liquidity: 0,
        dexUrl: '',
      };

      sendLog('Done!');
      return {
        token: stubToken,
        tier1: null,
        twitter: twitterAnalysis,
      };
    }

    sendLog('Fetching token from DexScreener...');
    let token = await this.tokenMetadataService.fetchFromDexScreener(address);

    if (!token) {
      sendLog('Not on DexScreener — trying pump.fun...');
      token = await this.tokenMetadataService.fetchFromPumpFun(address);
      if (token) {
        sendLog(`Found on pump.fun: ${token.name} ($${token.symbol})`);
      }
    } else if (!token.twitter || !token.website) {
      const pumpData = await this.tokenMetadataService.fetchFromPumpFun(address);
      if (pumpData) {
        if (!token.twitter && pumpData.twitter) {
          token.twitter = pumpData.twitter;
          sendLog(`Enriched from pump.fun: found twitter @${pumpData.twitter.split('/').pop()}`);
        }

        if (!token.website && pumpData.website) {
          token.website = pumpData.website;
          token.websites = [{ url: pumpData.website, label: 'Website' }];
          sendLog(`Enriched from pump.fun: found website ${pumpData.website}`);
        }
      }
    }

    if (!token) {
      return {
        tier1: null,
        twitter: null,
        error: 'Token not found',
      };
    }

    if (token.dexUrl) {
      sendLog(`Found: ${token.name} ($${token.symbol})`);
    }

    const tier1 = token.website ? runTier1(token.website) : null;
    if (tier1) {
      sendLog(`Domain check: ${tier1.passed ? tier1.domainType : tier1.reason}`);
    } else {
      sendLog('No website linked — skipping domain check');
    }

    let twitterAnalysis = null;
    if (token.twitter) {
      twitterAnalysis = await this.twitterAgentService.analyze(token.twitter, sendLog);
    } else {
      sendLog('No X/Twitter linked — skipping claim extraction');
    }

    sendLog('Done!');
    return {
      token,
      tier1,
      twitter: twitterAnalysis,
      ...(!token.website && { error: 'No website linked' }),
    };
  }
}
