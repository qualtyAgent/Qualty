import { Injectable } from '@nestjs/common';

import { VerificationResult, VerifyClaim } from '../types/verification';
import { verifyRunQueue } from './browser-agent/queue/verifyRunQueue';
import { verifyClaims } from './browser-agent';

@Injectable()
export class VerificationsService {
  async verify(url: string, claims: VerifyClaim[]): Promise<VerificationResult> {
    const useQueue = process.env.VERIFY_USE_QUEUE === 'true';
    const isProduction = process.env.NODE_ENV === 'production';
    const allowInProcessQueueInProd = process.env.VERIFY_ALLOW_INPROCESS_QUEUE_IN_PROD === 'true';

    // In-memory queue is intentionally disabled in production by default because
    // it is not durable across process crashes/restarts.
    if (useQueue && isProduction && !allowInProcessQueueInProd) {
      console.warn('[VERIFY_QUEUE] In-process queue disabled in production; running verification inline.');
      return verifyClaims(claims, url);
    }

    if (useQueue) {
      const queuedId = `verify-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
      return verifyRunQueue.enqueue(queuedId, () => verifyClaims(claims, url));
    }
    return verifyClaims(claims, url);
  }
}
