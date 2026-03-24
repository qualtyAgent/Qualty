import { Controller, Post } from '@nestjs/common';

import { DiscordWebhookService } from './discord-webhook.service';

@Controller('discord')
export class DiscordController {
  constructor(private readonly discordWebhookService: DiscordWebhookService) {}

  /** Sends a test embed with mock data to preview the Discord notification design. */
  @Post('test')
  async sendTest(): Promise<{ sent: boolean }> {
    await this.discordWebhookService.sendTest();
    return { sent: true };
  }
}
