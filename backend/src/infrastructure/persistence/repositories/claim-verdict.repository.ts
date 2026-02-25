import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

import { ClaimVerdict } from '../../../types/verification';
import { ClaimEntity } from '../entities/claim.entity';
import { ClaimVerdictEntity } from '../entities/claim-verdict.entity';

@Injectable()
export class ClaimVerdictRepository {
  private readonly logger = new Logger(ClaimVerdictRepository.name);

  constructor(
    @InjectRepository(ClaimVerdictEntity)
    private readonly repository: Repository<ClaimVerdictEntity>,
  ) {}

  /**
   * Saves browser agent verdicts for a verification run.
   * Matches each verdict to its claim by claim text, then creates
   * ClaimVerdictEntity rows linking the verdict to both the verification
   * and the original claim.
   *
   * @param verificationId - The verification run these verdicts belong to
   * @param claims - The ClaimEntity rows for this token (used for FK linking)
   * @param verdicts - The browser agent's per-claim verdicts
   */
  async saveVerdicts(
    verificationId: number,
    claims: ClaimEntity[],
    verdicts: ClaimVerdict[],
  ): Promise<ClaimVerdictEntity[]> {
    // Build a lookup map: claim text → ClaimEntity so we can link FKs
    const claimMap = new Map(claims.map((c) => [c.claim, c]));

    const entities: ClaimVerdictEntity[] = [];
    for (const verdict of verdicts) {
      const claimEntity = claimMap.get(verdict.claim);
      if (!claimEntity) {
        this.logger.warn(
          `Verdict for unknown claim text (verification ${verificationId}): "${verdict.claim.slice(0, 80)}"`,
        );
        continue;
      }

      entities.push(new ClaimVerdictEntity(verdict, claimEntity, verificationId));
    }

    if (entities.length === 0) return [];

    return this.repository.save(entities);
  }
}
