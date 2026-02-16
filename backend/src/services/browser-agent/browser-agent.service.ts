import { Injectable } from '@nestjs/common';

import { VerificationResult, VerifyClaim } from '../../types/verification';
import { verifyClaims } from './index';

@Injectable()
export class BrowserAgentService {
  async verify(url: string, claims: VerifyClaim[]): Promise<VerificationResult> {
    return verifyClaims(claims, url);
  }
}
