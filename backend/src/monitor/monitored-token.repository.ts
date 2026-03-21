import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

import { MonitoredTokenStatus } from '../types/monitor-status';
import { MonitoredTokenEntity } from './monitored-token.entity';

/** Paginated query result. */
export interface MonitoredTokensPaginated {
  items: MonitoredTokenEntity[];
  total: number;
}

@Injectable()
export class MonitoredTokenRepository {
  constructor(
    @InjectRepository(MonitoredTokenEntity)
    private readonly repository: Repository<MonitoredTokenEntity>,
  ) {}

  /** Creates a new status row for a monitored token. */
  async create(address: string): Promise<void> {
    await this.repository.save(
      this.repository.create({
        address,
        status: MonitoredTokenStatus.Monitoring,
      }),
    );
  }

  /** Updates the status of a monitored token. */
  async updateStatus(address: string, status: MonitoredTokenStatus): Promise<void> {
    await this.repository.update(address, { status });
  }

  /** Deletes a monitored token (stale eviction). */
  async remove(address: string): Promise<void> {
    await this.repository.delete(address);
  }

  /** Finds a single status row by address. */
  async findByAddress(address: string): Promise<MonitoredTokenEntity | null> {
    return this.repository.findOne({ where: { address }, relations: { token: true } });
  }

  /**
   * Paginated query — returns tokens with their metadata, filterable by status.
   * Eagerly loads the `token` relation so the controller can return full token data.
   */
  async findPaginated(page: number, limit: number, status?: MonitoredTokenStatus): Promise<MonitoredTokensPaginated> {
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
  async findActiveForWatchlist(): Promise<MonitoredTokenEntity[]> {
    return this.repository.find({
      where: { status: MonitoredTokenStatus.Monitoring },
      relations: { token: true },
      order: { detectedAt: 'DESC' },
    });
  }
}
