import { executeDeclareExternalPlatform } from '../../src/services/browser-agent/tools/declareExternalPlatform';
import { EvidenceArtifact } from '../../src/services/browser-agent/types';

// Minimal VLog mock — only the methods used by declareExternalPlatform
const mockVlog = { log: jest.fn(), human: jest.fn(), humanSection: jest.fn(), section: jest.fn() } as any;

describe('executeDeclareExternalPlatform', () => {
  beforeEach(() => jest.clearAllMocks());

  test('blocks when no evidence and totalSteps < 2 (premature exit guard)', () => {
    const evidence: EvidenceArtifact[] = [];
    const result = executeDeclareExternalPlatform(
      { platform: 'Discord bot', reason: 'Cannot test' },
      evidence,
      mockVlog,
      0,
    );

    // Should NOT stop investigation — agent needs to investigate more first
    expect(result.stopRequested).toBeUndefined();
    expect(result.text).toContain('Cannot declare external platform yet');
    // Should NOT push evidence (guard blocked it)
    expect(evidence.length).toBe(0);
  });

  test('allows call when at least 1 evidence artifact exists', () => {
    const evidence: EvidenceArtifact[] = [
      {
        type: 'ui',
        stage: 'capability_detected',
        claim_fragment: 'marketing page',
        location: 'https://example.com',
        payload: 'Found a marketing page describing the feature',
        strength: 'weak',
      },
    ];
    const result = executeDeclareExternalPlatform(
      { platform: 'Minecraft game server', reason: 'Feature is an in-game /battle command' },
      evidence,
      mockVlog,
      0, // No steps taken, but evidence is enough
    );

    // Should stop investigation immediately
    expect(result.stopRequested).toBe(true);
    expect(result.text).toContain('Claim declared untestable');
    // Should push a weak negative evidence artifact
    expect(evidence.length).toBe(2); // original + new
    expect(evidence[1].type).toBe('negative');
    expect(evidence[1].strength).toBe('weak');
    expect(evidence[1].claim_fragment).toBe('external platform: Minecraft game server');
    expect(evidence[1].payload).toContain('Minecraft game server');
    expect(evidence[1].payload).toContain('in-game /battle command');
  });

  test('allows call with 0 evidence but totalSteps >= 2', () => {
    const evidence: EvidenceArtifact[] = [];
    const result = executeDeclareExternalPlatform(
      { platform: 'Telegram bot', reason: 'Bot commands only work in Telegram' },
      evidence,
      mockVlog,
      3, // Agent made 3 investigation steps — enough to conclude it's untestable
    );

    // Should stop investigation — agent did enough work to justify the call
    expect(result.stopRequested).toBe(true);
    expect(result.text).toContain('Claim declared untestable');
    // Should push evidence (1 new artifact)
    expect(evidence.length).toBe(1);
    expect(evidence[0].claim_fragment).toBe('external platform: Telegram bot');
  });

  test('uses default values when platform/reason are missing', () => {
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
    const result = executeDeclareExternalPlatform({}, evidence, mockVlog, 0);

    expect(result.stopRequested).toBe(true);
    expect(evidence[1].claim_fragment).toBe('external platform: unknown platform');
    expect(evidence[1].payload).toContain('No reason provided');
  });
});
