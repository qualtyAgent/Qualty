import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';

// ============================================
// LearningEntity — Persistent browser-agent learning
// ============================================
// Each row represents a strategy learned from past browser-agent investigations.
// Learnings are matched to future claims via keyword overlap, scored with
// decay on failure (+0.2 success, -0.3 failure), and evicted below 0.2 score.
// Max 50 learnings enforced by the LearningsRepository.

@Entity({ name: 'learnings' })
export class LearningEntity {
  // Auto-generated UUID primary key.
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  // Quality score — starts at 1.0, boosted on success (+0.2), decayed on failure (-0.3).
  // Learnings with score < 0.2 are auto-pruned.
  @Column({ type: 'real' })
  score!: number;

  // Generic pattern description (not site-specific), e.g. "Widget pages with input-gated CTAs".
  @Column({ type: 'text' })
  sitePattern!: string;

  // What problem was encountered during the investigation.
  @Column({ type: 'text' })
  obstacle!: string;

  // How the problem was solved.
  @Column({ type: 'text' })
  solution!: string;

  // Concrete proof that the solution worked (evidence snippets).
  @Column({ type: 'text' })
  proofSketch!: string;

  // Keywords for matching against future claims (stored as a JSON array of strings).
  @Column({ type: 'jsonb' })
  claimKeywords!: string[];

  // How many times this learning was retrieved and used in a verification.
  @Column({ type: 'int', default: 0 })
  timesUsed!: number;

  // How many times using this learning led to a "verified" verdict.
  @Column({ type: 'int', default: 0 })
  timesSucceeded!: number;

  // Row creation timestamp.
  @CreateDateColumn({ type: 'timestamptz' })
  readonly createdAt!: Date;

  // Last row update timestamp.
  @UpdateDateColumn({ type: 'timestamptz' })
  readonly updatedAt!: Date;
}
