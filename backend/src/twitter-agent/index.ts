/**
 * Twitter agent barrel export.
 *
 * Re-exports the public API of the twitter agent package so consumers
 * can import everything from a single path:
 *
 * ```typescript
 * import { TwitterAgentService, SocialDataService } from './twitter-agent';
 * ```
 */

export { TwitterAgentModule } from './twitter-agent.module';
export { TwitterAgentService } from './twitter-agent.service';
export {
  SocialDataService,
  SocialDataUnavailableError,
  SOCIALDATA_OUTAGE_KEY,
  SOCIALDATA_OUTAGE_TTL_SECONDS,
} from './social-data.service';
export type { SocialDataTwitterProfile, SocialDataTweet } from './types';
