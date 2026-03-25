import { buildVerificationEmbed } from '../../src/discord/embed-builder';
import { ClaimStatus } from '../../src/types/verification';
import { mockClaimVerdict, mockToken, mockVerificationResult } from '../mocks/factories';

describe('buildVerificationEmbed', () => {
  it('builds a complete embed with token metadata and verdicts', () => {
    const token = mockToken();
    const result = mockVerificationResult();

    const embed = buildVerificationEmbed(token, result);

    expect(embed.title).toBe('TEST | TestToken');
    expect(embed.description).toContain('solscan.io/token/So1anaAddr3ss');
    expect(embed.description).toContain('testtoken.com');
    expect(embed.description).toContain('@testtoken');
    expect(embed.description).toContain('Claim 01');
    expect(embed.description).toContain('Claim 02');
    expect(embed.description).toContain('✅');
    expect(embed.description).toContain('❌');
    expect(embed.timestamp).toBeDefined();
  });

  it('uses green color when majority of verdicts are verified', () => {
    const result = mockVerificationResult({
      verdicts: [
        mockClaimVerdict({ status: 'verified' }),
        mockClaimVerdict({ status: 'verified' }),
        mockClaimVerdict({ status: 'untestable' }),
      ],
    });

    const embed = buildVerificationEmbed(mockToken(), result);
    expect(embed.color).toBe(0x22c55e);
  });

  it('uses red color when any verdict is larp', () => {
    const result = mockVerificationResult({
      verdicts: [mockClaimVerdict({ status: 'verified' }), mockClaimVerdict({ status: 'larp' })],
    });

    const embed = buildVerificationEmbed(mockToken(), result);
    expect(embed.color).toBe(0xef4444);
  });

  it('uses red color for drainer tokens', () => {
    const result = mockVerificationResult({ isDrainer: true });
    const embed = buildVerificationEmbed(mockToken(), result);

    expect(embed.color).toBe(0xef4444);
    expect(embed.description).toContain('DRAINER DETECTED');
  });

  it('uses yellow color for mixed results with some verified but no larp', () => {
    const result = mockVerificationResult({
      verdicts: [
        mockClaimVerdict({ status: 'verified' }),
        mockClaimVerdict({ status: 'broken' }),
        mockClaimVerdict({ status: 'untestable' }),
      ],
    });

    const embed = buildVerificationEmbed(mockToken(), result);
    expect(embed.color).toBe(0xeab308);
  });

  it('uses gray color when all verdicts are untestable', () => {
    const result = mockVerificationResult({
      verdicts: [mockClaimVerdict({ status: 'untestable' }), mockClaimVerdict({ status: 'site_not_functioning' })],
    });

    const embed = buildVerificationEmbed(mockToken(), result);
    expect(embed.color).toBe(0x6b7280);
  });

  it('uses gray color when there are no verdicts', () => {
    const result = mockVerificationResult({ verdicts: [] });
    const embed = buildVerificationEmbed(mockToken(), result);

    expect(embed.color).toBe(0x6b7280);
    expect(embed.description).toContain('No verdicts');
  });

  it('includes correct emoji for each verdict status', () => {
    const statusEmojis: [ClaimStatus, string][] = [
      ['verified', '✅'],
      ['larp', '❌'],
      ['broken', '⚠️'],
      ['untestable', '❓'],
      ['site_not_functioning', '💀'],
      ['inconclusive', '🔍'],
    ];

    for (const [status, emoji] of statusEmojis) {
      const result = mockVerificationResult({
        verdicts: [mockClaimVerdict({ claim: `Test ${status}`, status })],
      });
      const embed = buildVerificationEmbed(mockToken(), result);
      expect(embed.description).toContain(emoji);
    }
  });

  it('builds summary with verdict counts', () => {
    const result = mockVerificationResult({
      verdicts: [
        mockClaimVerdict({ status: 'verified' }),
        mockClaimVerdict({ status: 'verified' }),
        mockClaimVerdict({ status: 'larp' }),
        mockClaimVerdict({ status: 'untestable' }),
      ],
    });

    const embed = buildVerificationEmbed(mockToken(), result);
    expect(embed.description).toContain('2/4 verified');
    expect(embed.description).toContain('1 larp');
    expect(embed.description).toContain('1 untestable');
  });

  it('truncates claims when there are more than 15', () => {
    const verdicts = Array.from({ length: 20 }, (_, i) =>
      mockClaimVerdict({ claim: `Claim number ${i + 1}`, status: 'verified' }),
    );
    const result = mockVerificationResult({ verdicts });

    const embed = buildVerificationEmbed(mockToken(), result);
    expect(embed.description).toContain('Claim 15');
    expect(embed.description).not.toContain('Claim 16');
    expect(embed.description).toContain('…and 5 more claims');
  });

  it('truncates long claim text', () => {
    const longClaim = 'A'.repeat(300);
    const result = mockVerificationResult({
      verdicts: [mockClaimVerdict({ claim: longClaim })],
    });

    const embed = buildVerificationEmbed(mockToken(), result);
    // Should be truncated with ellipsis
    expect(embed.description).not.toContain(longClaim);
    expect(embed.description).toContain('…');
  });

  it('truncates long evidence text', () => {
    const longEvidence = 'B'.repeat(500);
    const result = mockVerificationResult({
      verdicts: [mockClaimVerdict({ evidence: longEvidence })],
    });

    const embed = buildVerificationEmbed(mockToken(), result);
    expect(embed.description).not.toContain(longEvidence);
  });

  it('handles missing optional token fields gracefully', () => {
    const token = mockToken({ image: undefined, twitter: undefined, website: undefined });
    const result = mockVerificationResult();

    const embed = buildVerificationEmbed(token, result);

    expect(embed.thumbnail).toBeUndefined();
    expect(embed.description).not.toContain('🌐');
    expect(embed.description).not.toContain('𝕏');
    // Should still have the address link
    expect(embed.description).toContain('solscan.io');
  });

  it('includes token image as thumbnail when available', () => {
    const token = mockToken({ image: 'https://img.example.com/token.png' });
    const result = mockVerificationResult();

    const embed = buildVerificationEmbed(token, result);
    expect(embed.thumbnail).toEqual({ url: 'https://img.example.com/token.png' });
  });

  it('keeps embed description under 4096 characters', () => {
    const verdicts = Array.from({ length: 15 }, (_, i) =>
      mockClaimVerdict({
        claim: `This is a moderately long claim text for claim number ${i + 1} that describes something`,
        evidence:
          'This evidence text is reasonably long and provides detail about what was found during the investigation of this particular claim.',
        status: i % 2 === 0 ? 'verified' : 'larp',
      }),
    );
    const result = mockVerificationResult({ verdicts });

    const embed = buildVerificationEmbed(mockToken(), result);
    expect(embed.description.length).toBeLessThanOrEqual(4096);
  });

  it('truncates description when it would exceed 4096 characters', () => {
    // Create 15 claims with max-length claim text and evidence to force overflow
    const verdicts = Array.from({ length: 15 }, (_, i) =>
      mockClaimVerdict({
        claim: `Claim ${i + 1}: ${'X'.repeat(190)}`,
        evidence: `Evidence: ${'Y'.repeat(290)}`,
        status: 'verified',
      }),
    );
    const result = mockVerificationResult({ verdicts });

    const embed = buildVerificationEmbed(mockToken(), result);
    expect(embed.description.length).toBeLessThanOrEqual(4096);
    expect(embed.description.endsWith('…')).toBe(true);
  });

  it('includes blockquoted evidence for each claim', () => {
    const result = mockVerificationResult({
      verdicts: [mockClaimVerdict({ evidence: 'Found the swap interface' })],
    });

    const embed = buildVerificationEmbed(mockToken(), result);
    expect(embed.description).toContain('> Found the swap interface');
  });

  it('pads claim numbers with two digits', () => {
    const result = mockVerificationResult({
      verdicts: [mockClaimVerdict({ claim: 'First claim' })],
    });

    const embed = buildVerificationEmbed(mockToken(), result);
    expect(embed.description).toContain('Claim 01');
  });

  it('makes website and twitter clickable markdown links', () => {
    const token = mockToken({ website: 'https://example.com', twitter: 'https://x.com/test' });
    const result = mockVerificationResult();

    const embed = buildVerificationEmbed(token, result);
    expect(embed.description).toContain('[example.com](https://example.com)');
    expect(embed.description).toContain('[@test](https://x.com/test)');
  });

  it('does not shorten addresses with 12 or fewer characters', () => {
    const token = mockToken({ address: 'ShortAddr' });
    const result = mockVerificationResult();

    const embed = buildVerificationEmbed(token, result);
    expect(embed.description).toContain('[ShortAddr](https://solscan.io/token/ShortAddr)');
  });

  it('links contract address to Solscan', () => {
    const token = mockToken({ address: '7akWM6p1RjNELPkRyypr1wzGrrinqsbqdfNP2Zytpump' });
    const result = mockVerificationResult();

    const embed = buildVerificationEmbed(token, result);
    expect(embed.description).toContain(
      '[7akWM6…pump](https://solscan.io/token/7akWM6p1RjNELPkRyypr1wzGrrinqsbqdfNP2Zytpump)',
    );
  });
});
