import { Injectable } from '@nestjs/common';

import { ClaimsRepository } from '../infrastructure/persistence/repositories/claims.repository';
import { TokenRepository } from '../infrastructure/persistence/repositories/token.repository';
import { LogFn } from '../types/common';
import { Token } from '../types/token';
import { TwitterAnalysis } from '../types/twitter';
import { runTier1, Tier1Result } from '../utils/domain';
import { extractDisplayHandle, isTwitterUrl } from '../utils/twitter';
import { TokenMetadataService } from './token-metadata.service';
import { TwitterAgentService } from './twitter-agent/twitter-agent.service';

interface ClaimsExtractionResult {
  token?: Token;
  tier1: Tier1Result | null;
  twitter: TwitterAnalysis | null;
  error?: string;
}

@Injectable()
export class ClaimsService {
  constructor(
    private readonly tokenMetadataService: TokenMetadataService,
    private readonly twitterAgentService: TwitterAgentService,
    private readonly tokenRepository: TokenRepository,
    private readonly claimsRepository: ClaimsRepository,
  ) {}

  private async persistClaimsExtraction(
    twitterUrl: string | null | undefined,
    analysis: TwitterAnalysis | null,
    sendLog: LogFn,
    token: Token,
  ): Promise<void> {
    if (!analysis) return;

    try {
      await this.tokenRepository.saveTokenExtraction({
        twitterUrl,
        analysis,
        token: {
          address: token.address,
          website: token.website,
          name: token.name,
          symbol: token.symbol,
        },
      });
      await this.claimsRepository.replaceTokenClaims({
        tokenAddress: token.address,
        claims: analysis.claims,
      });
      sendLog('Stored Twitter check in DB');
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      console.warn(`[DB] Failed to persist Twitter check: ${message}`);
      sendLog('Warning: failed to store Twitter check in DB');
    }
  }

  async extractClaims(address: string, sendLog: LogFn): Promise<ClaimsExtractionResult> {
    if (isTwitterUrl(address)) {
      const handle = extractDisplayHandle(address);
      sendLog(`Detected X link — extracting claims for ${handle}`);

      const twitterAnalysis = await this.twitterAgentService.analyze(address, sendLog);
      const twitterUrl = address.startsWith('http') ? address : `https://x.com/${handle.replace('@', '')}`;
      const stubToken: Token = {
        address: handle,
        name: handle,
        symbol: handle.replace('@', ''),
        image: '',
        website: '',
        websites: [],
        twitter: twitterUrl,
        telegram: '',
        marketCap: 0,
        liquidity: 0,
        dexUrl: '',
      };

      sendLog('No token CA available — skipping DB persistence');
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
      await this.persistClaimsExtraction(token.twitter, twitterAnalysis, sendLog, token);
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
