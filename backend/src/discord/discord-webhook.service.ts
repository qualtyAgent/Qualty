import { Injectable, Logger } from '@nestjs/common';
import axios, { AxiosInstance } from 'axios';
import axiosRetry from 'axios-retry';

import { CONFIG } from '../config';
import { TokenService } from '../token';
import { Token } from '../types/token';
import { VerificationResult } from '../types/verification';
import { buildVerificationEmbed, DiscordWebhookPayload } from './embed-builder';

@Injectable()
export class DiscordWebhookService {
  private readonly logger = new Logger(DiscordWebhookService.name);
  private readonly client: AxiosInstance;

  constructor(private readonly tokenService: TokenService) {
    this.client = axios.create({ timeout: 10_000 });

    axiosRetry(this.client, {
      retries: 3,
      retryDelay: axiosRetry.exponentialDelay,
      retryCondition: (error) => axiosRetry.isNetworkOrIdempotentRequestError(error) || error.response?.status === 429,
    });
  }

  /**
   * Sends a verification result to the configured Discord webhook.
   * Fire-and-forget — catches all errors internally and never throws.
   */
  async sendVerificationNotification(tokenAddress: string, result: VerificationResult): Promise<void> {
    if (!CONFIG.discord.webhookUrl) return;

    try {
      const token = await this.tokenService.findCached(tokenAddress);
      if (!token) {
        this.logger.warn(`Cannot send Discord notification — token not found: ${tokenAddress}`);
        return;
      }

      await this.postEmbed(token, result);
      this.logger.log(`Discord notification sent for ${token.symbol} (${tokenAddress})`);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(`Failed to send Discord notification for ${tokenAddress}: ${message}`);
    }
  }

  /**
   * Sends a test embed with realistic mock data so you can preview the design.
   * Hit `POST /api/v1/discord/test` to trigger this.
   */
  async sendTest(): Promise<void> {
    if (!CONFIG.discord.webhookUrl) {
      throw new Error('DISCORD_WEBHOOK_URL is not configured');
    }

    const mockToken: Token = {
      address: '7akWM6p1RjNELPkRyypr1wzGrrinqsbqdfNP2Zytpump',
      name: 'ExampleToken',
      symbol: 'EXAMPLE',
      image: 'https://dd.dexscreener.com/ds-data/tokens/solana/placeholder.png',
      marketCap: 45200,
      liquidity: 12100,
      dexUrl: 'https://dexscreener.com/solana/example',
      website: 'https://example.com',
      websites: [{ url: 'https://example.com', label: 'Website' }],
      twitter: 'https://x.com/exampletoken',
    };

    const mockResult: VerificationResult = {
      verdicts: [
        {
          claim: 'Integrates with Raydium for token swaps',
          status: 'verified',
          evidence: 'Swap interface found at /swap page, executed a test trade successfully with the session wallet.',
          reasonCode: 'REAL_OUTPUT_OBSERVED',
          confidence: 0.92,
        },
        {
          claim: 'Live portfolio tracker showing real-time balances',
          status: 'verified',
          evidence: 'Portfolio page loads wallet balances and token holdings correctly after connecting wallet.',
          reasonCode: 'REAL_OUTPUT_OBSERVED',
          confidence: 0.88,
        },
        {
          claim: 'AI-powered trading signals with 95% accuracy',
          status: 'larp',
          evidence: 'No signal feature found on any page. Navigation shows no signals or AI section.',
          reasonCode: 'NEGATIVE_PROOF',
          confidence: 0.85,
        },
        {
          claim: 'Staking pool with 12% APY rewards',
          status: 'broken',
          evidence:
            'Staking page exists at /stake but the deposit transaction fails with "insufficient pool balance" error.',
          reasonCode: 'MISSING_PRECONDITION',
          confidence: 0.78,
        },
        {
          claim: 'Telegram trading bot for automated orders',
          status: 'untestable',
          evidence: 'Feature lives on Telegram — external platform the browser agent cannot access.',
          reasonCode: 'EXTERNAL_PLATFORM',
          confidence: 0.95,
        },
        {
          claim: 'Mobile app available on App Store',
          status: 'inconclusive',
          evidence: 'App Store link found but could not verify the app is actually published and functional.',
          reasonCode: 'INSUFFICIENT_EVIDENCE',
          confidence: 0.45,
        },
      ],
      metadata: { stepsUsed: 47, totalTimeMs: 154_000, runId: 'test-run-001', apiCost: 0.42, llmCalls: 24 },
    };

    await this.postEmbed(mockToken, mockResult);
    this.logger.log('Discord test notification sent');
  }

  private async postEmbed(token: Token, result: VerificationResult): Promise<void> {
    const embed = buildVerificationEmbed(token, result);
    const payload: DiscordWebhookPayload = { embeds: [embed] };
    await this.client.post(CONFIG.discord.webhookUrl!, payload);
  }
}
