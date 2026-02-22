import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

import { ClaimVerdict } from '../../../types/verification';
import { ClaimEntity } from '../entities/claim.entity';

@Injectable()
export class ClaimRepository {
  constructor(
    @InjectRepository(ClaimEntity)
    private readonly repository: Repository<ClaimEntity>,
  ) {}

  /**
   * Updates claim rows with browser agent verdicts.
   * Matches each verdict to its claim row by claim text, then writes
   * the status, evidence, reasonCode, and confidence fields.
   */
  async updateClaimVerdicts(verificationId: number, verdicts: ClaimVerdict[]): Promise<void> {
    // Load all claims for this verification so we can match by claim text
    const claims = await this.repository.find({
      where: { verification: { id: verificationId } },
    });

    // Build a lookup map: claim text → ClaimEntity row
    const claimMap = new Map(claims.map((c) => [c.claim, c]));

    // Match each verdict to its DB row and update in place
    const updates: ClaimEntity[] = [];
    for (const verdict of verdicts) {
      const entity = claimMap.get(verdict.claim);
      if (!entity) continue;

      entity.status = verdict.status;
      entity.evidence = verdict.evidence ?? null;
      entity.reasonCode = verdict.reasonCode ?? null;
      entity.confidence = verdict.confidence ?? null;
      updates.push(entity);
    }

    if (updates.length > 0) {
      await this.repository.save(updates);
    }
  }
}
