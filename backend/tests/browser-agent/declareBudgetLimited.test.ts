import { executeDeclareBudgetLimited } from '../../src/services/browser-agent/tools/declareBudgetLimited';
import { EvidenceArtifact } from '../../src/services/browser-agent/types';

// Minimal VLog mock — only the methods used by declareBudgetLimited
const mockVlog = { log: jest.fn(), human: jest.fn(), humanSection: jest.fn(), section: jest.fn() } as any;

describe('executeDeclareBudgetLimited', () => {
  beforeEach(() => jest.clearAllMocks());

  test('blocks when no evidence and totalSteps < 2 (premature exit guard)', () => {
    const evidence: EvidenceArtifact[] = [];
    const result = executeDeclareBudgetLimited(
      { required_action: 'Seed tier mint (0.1 SOL fee)', reason: 'Only 0.046 SOL left' },
      evidence,
      mockVlog,
      0,
    );

    // Should NOT stop investigation — agent needs to investigate more first
    expect(result.stopRequested).toBeUndefined();
    expect(result.text).toContain('Cannot declare budget-limited yet');
    // Should NOT push evidence (guard blocked it)
    expect(evidence.length).toBe(0);
  });

  test('allows call when at least 1 evidence artifact exists', () => {
    const evidence: EvidenceArtifact[] = [
      {
        type: 'ui',
        stage: 'execution_attempted',
        claim_fragment: 'minting dashboard',
        location: 'https://app.solanodes.com',
        payload: 'Minting form validates input and shows tier options',
        strength: 'medium',
      },
    ];
    const result = executeDeclareBudgetLimited(
      {
        required_action: 'Seed tier mint requires 0.1 SOL fee',
        reason: 'Wallet has 0.046 SOL after acquiring NODE tokens. Mint fee exceeds remaining balance.',
      },
      evidence,
      mockVlog,
      0, // No steps taken, but evidence is enough
    );

    // Should stop investigation immediately
    expect(result.stopRequested).toBe(true);
    expect(result.text).toContain('Claim declared untestable due to insufficient wallet budget');
    // Should push a weak negative evidence artifact
    expect(evidence.length).toBe(2); // original + new
    expect(evidence[1].type).toBe('negative');
    expect(evidence[1].strength).toBe('weak');
    expect(evidence[1].claim_fragment).toBe('budget limited: Seed tier mint requires 0.1 SOL fee');
    expect(evidence[1].payload).toContain('insufficient SOL');
  });

  test('allows call with 0 evidence but totalSteps >= 2', () => {
    const evidence: EvidenceArtifact[] = [];
    const result = executeDeclareBudgetLimited(
      { required_action: 'Staking deposit of 0.5 SOL', reason: 'Only 0.09 SOL available' },
      evidence,
      mockVlog,
      3, // Agent made 3 investigation steps
    );

    // Should stop investigation — agent did enough work
    expect(result.stopRequested).toBe(true);
    expect(result.text).toContain('Claim declared untestable');
    // Should push evidence (1 new artifact)
    expect(evidence.length).toBe(1);
    expect(evidence[0].claim_fragment).toBe('budget limited: Staking deposit of 0.5 SOL');
    expect(evidence[0].payload).toContain('budget limitation');
  });

  test('uses default values when required_action/reason are missing', () => {
    const evidence: EvidenceArtifact[] = [
      {
        type: 'ui',
        stage: 'capability_detected',
        claim_fragment: 'test',
        location: 'https://example.com',
        payload: 'test',
        strength: 'weak',
      },
    ];
    const result = executeDeclareBudgetLimited({}, evidence, mockVlog, 0);

    expect(result.stopRequested).toBe(true);
    expect(evidence[1].claim_fragment).toBe('budget limited: on-chain operation');
    expect(evidence[1].payload).toContain('Insufficient SOL');
  });
});
