import { Injectable } from '@nestjs/common';

import { LogFn } from '../types/common';
import { VerificationResult, VerifyClaim } from '../types/verification';
import { verifyClaims } from './browser-agent';
import { verifyRunQueue } from './browser-agent/queue/verifyRunQueue';

@Injectable()
export class VerificationsService {
  // @param tokenAddress — Optional Solana mint address of the token being scanned.
  //   Threaded to verifyClaims so swap_tokens can default to the scanned token.
  //   Omit for standalone verifications not tied to a specific token scan.
  // @param onLog — Optional SSE log callback. When provided, per-stage timing durations
  //   are sent to the client's SSE stream (in addition to server-side vlog files).
  //   Threaded from the controller's sendLog function through to verifyClaims.
  async verify(url: string, claims: VerifyClaim[], tokenAddress?: string, onLog?: LogFn): Promise<VerificationResult> {
    const useQueue = process.env.VERIFY_USE_QUEUE === 'true';
    const isProduction = process.env.NODE_ENV === 'production';
    const allowInProcessQueueInProd = process.env.VERIFY_ALLOW_INPROCESS_QUEUE_IN_PROD === 'true';

    // In-memory queue is intentionally disabled in production by default because
    // it is not durable across process crashes/restarts.
    if (useQueue && isProduction && !allowInProcessQueueInProd) {
      console.warn('[VERIFY_QUEUE] In-process queue disabled in production; running verification inline.');
      return verifyClaims(claims, url, tokenAddress, onLog);
    }

    if (useQueue) {
      const queuedId = `verify-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
      return verifyRunQueue.enqueue(queuedId, () => verifyClaims(claims, url, tokenAddress, onLog));
    }
    return verifyClaims(claims, url, tokenAddress, onLog);
  }
}
