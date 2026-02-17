import { Injectable } from '@nestjs/common';

import { VerificationResult, VerifyClaim } from '../types/verification';
import { verifyClaims } from './browser-agent';

@Injectable()
export class VerificationsService {
  async verify(url: string, claims: VerifyClaim[]): Promise<VerificationResult> {
    return verifyClaims(claims, url);
  }
}
