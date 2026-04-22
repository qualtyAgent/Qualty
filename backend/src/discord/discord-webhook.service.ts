import { Injectable, Logger } from '@nestjs/common';
import axios, { AxiosInstance } from 'axios';
import axiosRetry from 'axios-retry';

import { CONFIG } from '../config';
import { TokenService } from '../token';
import { SprintResult } from '../types/sprinter';
import { Token } from '../types/token';
import { VerificationResult } from '../types/verification';
import { buildVerificationEmbed, buildWebhookPayload } from './embed-builder';

@Injectable()
export class DiscordWebhookService {
  private readonly logger = new Logger(DiscordWebhookService.name);
  private readonly client: AxiosInstance;

  constructor(private readonly tokenService: TokenService) {
    this.client = axios.create({ timeout: 10_000 });

    axiosRetry(this.client, {
      retries: 3,
      retryDelay: axiosRetry.exponentialDelay,
      retryCondition: (error) => {
        const status = error.response?.status;
        // Only retry on explicit server responses — never on network errors
        // where the POST may have already been accepted by Discord.
        return status === 429 || (status !== undefined && status >= 500);
      },
    });
  }

  /**
   * Sends a verification result to the configured Discord webhook.
   * Fire-and-forget — catches all errors internally and never throws.
   *
   * @param sprint - Optional Sprinter scan result. When present, the embed
   *   footer includes a 2-line summary (Has CA / X match).
   */
  async sendVerificationNotification(
    tokenAddress: string,
    result: VerificationResult,
    sprint?: SprintResult | null,
  ): Promise<void> {
    if (!CONFIG.discord.webhookUrl) return;

    try {
      const token = await this.tokenService.findCached(tokenAddress);
      if (!token) {
        this.logger.warn(`Cannot send Discord notification — token not found: ${tokenAddress}`);
        return;
      }

      await this.postEmbed(token, result, sprint);
      this.logger.log(`Discord notification sent for ${token.symbol} (${tokenAddress})`);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(`Failed to send Discord notification for ${tokenAddress}: ${message}`);
    }
  }

  private async postEmbed(token: Token, result: VerificationResult, sprint?: SprintResult | null): Promise<void> {
    const embed = buildVerificationEmbed(token, result, sprint);
    const payload = buildWebhookPayload(embed);
    await this.client.post(CONFIG.discord.webhookUrl!, payload);
  }
}
