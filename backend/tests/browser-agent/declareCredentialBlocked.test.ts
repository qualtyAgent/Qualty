import { executeDeclareCredentialBlocked } from '../../src/services/browser-agent/tools/declareCredentialBlocked';
import { EvidenceArtifact } from '../../src/services/browser-agent/types';

// Minimal VLog mock — only the methods used by declareCredentialBlocked
const mockVlog = { log: jest.fn(), human: jest.fn(), humanSection: jest.fn(), section: jest.fn() } as any;

describe('executeDeclareCredentialBlocked', () => {
  beforeEach(() => jest.clearAllMocks());

  test('blocks when no evidence and totalSteps < 2 (premature exit guard)', () => {
    const evidence: EvidenceArtifact[] = [];
    const result = executeDeclareCredentialBlocked(
      { provider: 'Helius', credential_type: 'API key' },
      evidence,
      mockVlog,
      0,
    );

    // Should NOT stop investigation — agent needs to investigate more first
    expect(result.stopRequested).toBeUndefined();
    expect(result.text).toContain('Cannot declare credential-blocked yet');
    // Should NOT push evidence (guard blocked it)
    expect(evidence.length).toBe(0);
  });

  test('allows call when at least 1 evidence artifact exists', () => {
    const evidence: EvidenceArtifact[] = [
      {
        type: 'ui',
        stage: 'capability_detected',
        claim_fragment: 'API key input field',
        location: 'https://example.com/settings',
        payload: 'Found an API key input field labeled "Helius API Key"',
        strength: 'weak',
      },
    ];
    const result = executeDeclareCredentialBlocked(
      { provider: 'Helius', credential_type: 'API key' },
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
    expect(evidence[1].claim_fragment).toBe('credential blocked: Helius');
    expect(evidence[1].payload).toContain('Helius');
    expect(evidence[1].payload).toContain('API key');
  });

  test('allows call with 0 evidence but totalSteps >= 2', () => {
    const evidence: EvidenceArtifact[] = [];
    const result = executeDeclareCredentialBlocked(
      { provider: 'Alchemy', credential_type: 'secret key' },
      evidence,
      mockVlog,
      3, // Agent made 3 investigation steps — enough to conclude it's credential-blocked
    );

    // Should stop investigation — agent did enough work to justify the call
    expect(result.stopRequested).toBe(true);
    expect(result.text).toContain('Claim declared untestable');
    // Should push evidence (1 new artifact)
    expect(evidence.length).toBe(1);
    expect(evidence[0].claim_fragment).toBe('credential blocked: Alchemy');
    expect(evidence[0].payload).toContain('secret key');
  });

  test('uses default values when provider/credential_type are missing', () => {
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
    const result = executeDeclareCredentialBlocked({}, evidence, mockVlog, 0);

    expect(result.stopRequested).toBe(true);
    expect(evidence[1].claim_fragment).toBe('credential blocked: unknown provider');
    expect(evidence[1].payload).toContain('API key');
  });
});
