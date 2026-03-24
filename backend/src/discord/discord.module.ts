import { Module } from '@nestjs/common';

import { TokenModule } from '../token';
import { DiscordController } from './discord.controller';
import { DiscordWebhookService } from './discord-webhook.service';

@Module({
  imports: [TokenModule],
  controllers: [DiscordController],
  providers: [DiscordWebhookService],
  exports: [DiscordWebhookService],
})
export class DiscordModule {}
