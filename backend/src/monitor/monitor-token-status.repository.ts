import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

import { MonitorTokenStatus } from '../types/monitor-status';
import { MonitorTokenStatusEntity } from './monitor-token-status.entity';

/** Paginated query result. */
export interface PaginatedMonitorTokens {
  items: MonitorTokenStatusEntity[];
  total: number;
}

@Injectable()
export class MonitorTokenStatusRepository {
  constructor(
    @InjectRepository(MonitorTokenStatusEntity)
    private readonly repository: Repository<MonitorTokenStatusEntity>,
  ) {}

  /** Creates a new status row for a monitored token. */
  async create(address: string): Promise<void> {
    await this.repository.save(
      this.repository.create({
        address,
        status: MonitorTokenStatus.Monitoring,
      }),
    );
  }

  /** Updates the status of a monitored token. */
  async updateStatus(address: string, status: MonitorTokenStatus): Promise<void> {
    await this.repository.update(address, { status });
  }

  /** Deletes a monitored token (stale eviction). */
  async remove(address: string): Promise<void> {
    await this.repository.delete(address);
  }

  /** Finds a single status row by address. */
  async findByAddress(address: string): Promise<MonitorTokenStatusEntity | null> {
    return this.repository.findOne({ where: { address }, relations: { token: true } });
  }

  /**
   * Paginated query — returns tokens with their metadata, filterable by status.
   * Eagerly loads the `token` relation so the controller can return full token data.
   */
  async findPaginated(page: number, limit: number, status?: MonitorTokenStatus): Promise<PaginatedMonitorTokens> {
    const qb = this.repository
      .createQueryBuilder('mts')
      .leftJoinAndSelect('mts.token', 'token')
      .orderBy('mts.detectedAt', 'DESC')
      .skip(page * limit)
      .take(limit);

    if (status) {
      qb.where('mts.status = :status', { status });
    }

    const [items, total] = await qb.getManyAndCount();
    return { items, total };
  }

  /** Finds all active (monitoring) tokens — for leader failover trade watchlist rebuild. */
  async findActiveForWatchlist(): Promise<MonitorTokenStatusEntity[]> {
    return this.repository.find({
      where: { status: MonitorTokenStatus.Monitoring },
      relations: { token: true },
      order: { detectedAt: 'DESC' },
    });
  }
}
