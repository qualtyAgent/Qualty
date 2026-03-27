import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { Request } from 'express';

import { CONFIG } from '../../config';

/**
 * Guards internal-only endpoints with a shared secret.
 *
 * Checks the `X-Internal-Key` header against `MONITOR_INTERNAL_SECRET`.
 * Fail-closed: if the secret is empty or the header doesn't match, the
 * request is rejected with 403. No environment-based exceptions.
 *
 * Set `MONITOR_INTERNAL_SECRET` in the root `.env` file.
 */
@Injectable()
export class InternalGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const secret = CONFIG.monitor.internalSecret;
    if (!secret) throw new ForbiddenException('Internal endpoint not configured');

    const request = context.switchToHttp().getRequest<Request>();
    const header = request.headers['x-internal-key'];

    if (header !== secret) throw new ForbiddenException('Invalid internal key');

    return true;
  }
}
