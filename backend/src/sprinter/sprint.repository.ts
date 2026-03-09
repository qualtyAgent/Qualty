import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

import { TokenEntity } from '../token/token.entity';
import { SprintCheckResult } from '../types/sprinter';
import { DomainCheckResult } from '../types/verification-pipeline';
import { SprintEntity } from './sprint.entity';

// ============================
// Input types
// ============================

/** Fields needed to persist a new sprint result. */
export interface CreateSprintInput {
  /** Token contract address this sprint belongs to. */
  address: string;
  /** Traffic-light check verdicts (CA, Twitter/X). */
  checks: SprintCheckResult[];
  /** URLs of all pages visited during the crawl. */
  pagesVisited: string[];
  /** Whether the site was unreachable (DNS, timeout, Cloudflare). */
  siteUnreachable: boolean;
  /** Wall-clock crawl duration in milliseconds. */
  durationMs: number;
  /** Domain classification result (null if no website). */
  domainCheckResult: DomainCheckResult | null;
  /** Top-level error message (e.g. "Token has no website"). */
  error?: string;
}

// ============================
// Repository
// ============================

@Injectable()
export class SprintRepository {
  constructor(
    @InjectRepository(SprintEntity)
    private readonly repository: Repository<SprintEntity>,
  ) {}

  /**
   * Finds the most recent sprint result for a token address.
   * Eagerly loads the `token` relation so `toSprintResult()` can
   * call `token.toToken()` without an extra query.
   * Returns null if no sprint has been cached for this address.
   */
  async findLatestByAddress(address: string): Promise<SprintEntity | null> {
    return this.repository.findOne({
      where: { token: { address } },
      order: { createdAt: 'DESC' },
      relations: { token: true },
    });
  }

  /**
   * Persists a new sprint result.
   * Links to the token via a partial `TokenEntity` reference — TypeORM
   * resolves the FK from the address without loading the full entity.
   */
  async save(input: CreateSprintInput): Promise<SprintEntity> {
    return this.repository.save(
      this.repository.create({
        token: { address: input.address } as TokenEntity,
        checks: input.checks,
        pagesVisited: input.pagesVisited,
        siteUnreachable: input.siteUnreachable,
        durationMs: input.durationMs,
        domainCheckResult: input.domainCheckResult,
        error: input.error ?? null,
      }),
    );
  }
}
