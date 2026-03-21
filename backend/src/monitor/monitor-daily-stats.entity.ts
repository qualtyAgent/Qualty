import { Column, Entity, PrimaryColumn } from 'typeorm';

/**
 * Daily aggregate stats for the monitor.
 * One row per UTC date, populated by the midnight snapshot job.
 */
@Entity({ name: 'monitor_daily_stats' })
export class MonitorDailyStatsEntity {
  /** UTC date string (YYYY-MM-DD). */
  @PrimaryColumn({ type: 'date' })
  date!: string;

  @Column({ type: 'int', default: 0 })
  totalLaunched!: number;

  @Column({ type: 'int', default: 0 })
  utilityDetected!: number;

  @Column({ type: 'int', default: 0 })
  verifiedCount!: number;

  @Column({ type: 'int', default: 0 })
  droppedCount!: number;
}
