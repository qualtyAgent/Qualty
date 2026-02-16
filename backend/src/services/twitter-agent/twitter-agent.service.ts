import { Injectable } from '@nestjs/common';

import { LogFn } from '../../types/common';
import { TwitterAnalysis } from '../../types/twitter';
import { analyzeTwitter } from './index';

@Injectable()
export class TwitterAgentService {
  async analyze(twitterUrl: string, log: LogFn): Promise<TwitterAnalysis | null> {
    return analyzeTwitter(twitterUrl, log);
  }
}
