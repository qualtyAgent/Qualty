import { Injectable } from '@nestjs/common';

import { LearningsRepository } from '../infrastructure/persistence/repositories/learnings.repository';
import { VerificationResult, VerifyClaim } from '../types/verification';
import { verifyClaims } from './browser-agent';
import { verifyRunQueue } from './browser-agent/queue/verifyRunQueue';

@Injectable()
export class VerificationsService {
  // Inject the LearningsRepository so we can pass it to the browser agent orchestrator.
  constructor(private readonly learningsRepo: LearningsRepository) {}

  async verify(url: string, claims: VerifyClaim[]): Promise<VerificationResult> {
    const useQueue = process.env.VERIFY_USE_QUEUE === 'true';
    const isProduction = process.env.NODE_ENV === 'production';
    const allowInProcessQueueInProd = process.env.VERIFY_ALLOW_INPROCESS_QUEUE_IN_PROD === 'true';

    // In-memory queue is intentionally disabled in production by default because
    // it is not durable across process crashes/restarts.
    if (useQueue && isProduction && !allowInProcessQueueInProd) {
      console.warn('[VERIFY_QUEUE] In-process queue disabled in production; running verification inline.');
      return verifyClaims(claims, url, this.learningsRepo);
    }

    if (useQueue) {
      const queuedId = `verify-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
      return verifyRunQueue.enqueue(queuedId, () => verifyClaims(claims, url, this.learningsRepo));
    }
    return verifyClaims(claims, url, this.learningsRepo);
  }
}
