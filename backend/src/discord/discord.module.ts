import { Module } from '@nestjs/common';

import { TokenModule } from '../token';
import { DiscordWebhookService } from './discord-webhook.service';

@Module({
  imports: [TokenModule],
  providers: [DiscordWebhookService],
  exports: [DiscordWebhookService],
})
export class DiscordModule {}
