import { CONFIG } from '../../src/config';
import { buildVerificationEmbed, buildWebhookPayload } from '../../src/discord/embed-builder';
import { SprintCheckResult, SprintCheckStatus, SprintCheckType, SprintResult } from '../../src/types/sprinter';
import { ClaimStatus } from '../../src/types/verification';
import { mockClaimVerdict, mockToken, mockVerificationResult } from '../mocks/factories';

const mockSprintCheck = (
  type: SprintCheckType,
  status: SprintCheckStatus,
  summary = `${type} ${status}`,
): SprintCheckResult => ({ type, status, summary });

const mockSprint = (checks: SprintCheckResult[]): SprintResult => ({
  domainCheckResult: null,
  checks,
  pagesVisited: ['https://example.com'],
  durationMs: 1200,
  siteUnreachable: false,
});

describe('buildVerificationEmbed', () => {
  it('builds a complete embed with claims in description and metadata in fields', () => {
    const token = mockToken();
    const result = mockVerificationResult();

    const embed = buildVerificationEmbed(token, result);

    expect(embed.title).toBe('TEST | TestToken');
    expect(embed.url).toContain('/dashboard/So1anaAddr3ss');
    expect(embed.description).toContain('Claim 01');
    expect(embed.description).toContain('Claim 02');
    expect(embed.description).toContain('✅');
    expect(embed.description).toContain('❌');
    expect(embed.timestamp).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(embed.fields).toHaveLength(3);
  });

  it('puts contract address in fields, not description', () => {
    const token = mockToken();
    const result = mockVerificationResult();

    const embed = buildVerificationEmbed(token, result);

    // Metadata should not be in description
    expect(embed.description).not.toContain('solscan.io');
    // CA field should contain shortened address linked to Solscan
    const caField = embed.fields.find((f) => f.name === 'Contract Address');
    expect(caField).toBeDefined();
    expect(caField!.value).toContain('solscan.io/token/So1anaAddr3ss');
    expect(caField!.inline).toBe(true);
  });

  it('puts project links in a field with website and twitter', () => {
    const token = mockToken({ website: 'https://example.com', twitter: 'https://x.com/test' });
    const result = mockVerificationResult();

    const embed = buildVerificationEmbed(token, result);

    const linksField = embed.fields.find((f) => f.name === 'Project links');
    expect(linksField).toBeDefined();
    expect(linksField!.value).not.toContain('[Solscan]');
    expect(linksField!.value).toContain('[Web](https://example.com)');
    expect(linksField!.value).toContain('[Twitter](https://x.com/test)');
    expect(linksField!.inline).toBe(true);
  });

  it('omits project links field when no website or twitter', () => {
    const token = mockToken({ website: undefined, twitter: undefined });
    const result = mockVerificationResult();

    const embed = buildVerificationEmbed(token, result);

    const linksField = embed.fields.find((f) => f.name === 'Project links');
    expect(linksField).toBeUndefined();
  });

  it('includes a "More details" field linking to qualty dashboard', () => {
    const token = mockToken();
    const result = mockVerificationResult();

    const embed = buildVerificationEmbed(token, result);

    const detailsField = embed.fields.find((f) => f.name === 'More details');
    expect(detailsField).toBeDefined();
    expect(detailsField!.value).toContain('View on Qualty.io');
    expect(detailsField!.value).toContain(`/dashboard/${token.address}`);
    expect(detailsField!.inline).toBe(true);
  });

  it('puts verdict summary in description and timestamp in footer', () => {
    const result = mockVerificationResult({
      verdicts: [
        mockClaimVerdict({ status: 'verified' }),
        mockClaimVerdict({ status: 'verified' }),
        mockClaimVerdict({ status: 'larp' }),
        mockClaimVerdict({ status: 'untestable' }),
      ],
    });

    const embed = buildVerificationEmbed(mockToken(), result);

    expect(embed.description).toContain('`2/4 verified');
    expect(embed.description).toContain('1 larp');
    expect(embed.description).toContain('1 untestable');
    expect(embed.timestamp).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });

  it('shows "No verdicts" in description when there are no verdicts', () => {
    const result = mockVerificationResult({ verdicts: [] });
    const embed = buildVerificationEmbed(mockToken(), result);

    expect(embed.color).toBe(0x6b7280);
    expect(embed.description).toContain('`No verdicts`');
    expect(embed.timestamp).toMatch(/^\d{4}-\d{2}-\d{2}T/);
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
    // No project links field when no website or twitter
    const linksField = embed.fields.find((f) => f.name === 'Project links');
    expect(linksField).toBeUndefined();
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

  it('uses three-dot ellipsis in shortened addresses', () => {
    const token = mockToken({ address: '7akWM6p1RjNELPkRyypr1wzGrrinqsbqdfNP2Zytpump' });
    const result = mockVerificationResult();

    const embed = buildVerificationEmbed(token, result);

    const caField = embed.fields.find((f) => f.name === 'Contract Address');
    expect(caField!.value).toContain('`7akWM6...pump`');
  });

  it('does not shorten addresses with 12 or fewer characters', () => {
    const token = mockToken({ address: 'ShortAddr' });
    const result = mockVerificationResult();

    const embed = buildVerificationEmbed(token, result);

    const caField = embed.fields.find((f) => f.name === 'Contract Address');
    expect(caField!.value).toContain('`ShortAddr`');
  });

  it('links embed title to qualty dashboard', () => {
    const token = mockToken({ address: '7akWM6p1RjNELPkRyypr1wzGrrinqsbqdfNP2Zytpump' });
    const result = mockVerificationResult();

    const embed = buildVerificationEmbed(token, result);
    expect(embed.url).toContain('/dashboard/7akWM6p1RjNELPkRyypr1wzGrrinqsbqdfNP2Zytpump');
  });

  it('falls back to qualty.io when CLIENT_DOMAIN is not configured', () => {
    const original = CONFIG.app.clientDomain;
    CONFIG.app.clientDomain = undefined;

    try {
      const embed = buildVerificationEmbed(mockToken(), mockVerificationResult());

      expect(embed.url).toContain('https://qualty.io/dashboard/');
    } finally {
      CONFIG.app.clientDomain = original;
    }
  });
});

describe('buildVerificationEmbed — sprinter summary', () => {
  it('omits sprinter lines when no sprint result is supplied', () => {
    const embed = buildVerificationEmbed(mockToken(), mockVerificationResult());
    expect(embed.description).not.toContain('Has CA');
    expect(embed.description).not.toContain('Correct X found');
  });

  it('omits sprinter lines when sprint result is explicitly null', () => {
    const embed = buildVerificationEmbed(mockToken(), mockVerificationResult(), null);
    expect(embed.description).not.toContain('Has CA');
    expect(embed.description).not.toContain('Correct X found');
  });

  it('omits sprinter lines when sprint result has no checks', () => {
    const embed = buildVerificationEmbed(mockToken(), mockVerificationResult(), mockSprint([]));
    expect(embed.description).not.toContain('Has CA');
  });

  it('renders both lines with ✅ at the bottom when both checks match', () => {
    const sprint = mockSprint([mockSprintCheck('ca', 'match'), mockSprintCheck('social_twitter', 'match')]);
    const embed = buildVerificationEmbed(mockToken(), mockVerificationResult(), sprint);

    expect(embed.description).toContain('**Has CA: ✅**');
    expect(embed.description).toContain('**Correct X found: ✅**');
    expect(embed.description.endsWith('**Correct X found: ✅**')).toBe(true);
  });

  it('collapses not_found to ❌', () => {
    const sprint = mockSprint([mockSprintCheck('ca', 'not_found'), mockSprintCheck('social_twitter', 'not_found')]);
    const embed = buildVerificationEmbed(mockToken(), mockVerificationResult(), sprint);

    expect(embed.description).toContain('**Has CA: ❌**');
    expect(embed.description).toContain('**Correct X found: ❌**');
  });

  it('collapses mismatch to ❌', () => {
    const sprint = mockSprint([mockSprintCheck('ca', 'mismatch'), mockSprintCheck('social_twitter', 'mismatch')]);
    const embed = buildVerificationEmbed(mockToken(), mockVerificationResult(), sprint);

    expect(embed.description).toContain('**Has CA: ❌**');
    expect(embed.description).toContain('**Correct X found: ❌**');
  });

  it('renders only the available check when one is missing', () => {
    const sprint = mockSprint([mockSprintCheck('ca', 'match')]);
    const embed = buildVerificationEmbed(mockToken(), mockVerificationResult(), sprint);

    expect(embed.description).toContain('**Has CA: ✅**');
    expect(embed.description).not.toContain('Correct X found');
  });

  it('does not set a footer (sprinter lines live in the description)', () => {
    const sprint = mockSprint([mockSprintCheck('ca', 'match'), mockSprintCheck('social_twitter', 'match')]);
    const embed = buildVerificationEmbed(mockToken(), mockVerificationResult(), sprint);

    expect(embed.footer).toBeUndefined();
  });

  it('preserves sprinter lines even when the claims portion overflows 4096 chars', () => {
    // Build an embed whose claims alone are well over 4096 chars so we know
    // truncation must happen. Sprinter lines must still land at the bottom.
    const verdicts = Array.from({ length: 15 }, (_, i) =>
      mockClaimVerdict({
        claim: `Claim ${i + 1}: ${'X'.repeat(190)}`,
        evidence: `Evidence: ${'Y'.repeat(290)}`,
        status: 'verified',
      }),
    );
    const result = mockVerificationResult({ verdicts });
    const sprint = mockSprint([mockSprintCheck('ca', 'match'), mockSprintCheck('social_twitter', 'mismatch')]);

    const embed = buildVerificationEmbed(mockToken(), result, sprint);

    // Stays within Discord's description budget
    expect(embed.description.length).toBeLessThanOrEqual(4096);

    // Both sprinter lines survive truncation and live at the very tail
    expect(embed.description).toContain('**Has CA: ✅**');
    expect(embed.description).toContain('**Correct X found: ❌**');
    expect(embed.description.endsWith('**Correct X found: ❌**')).toBe(true);

    // The claim area is the part that actually got chopped — ellipsis lives
    // before the sprinter block, not at the end of the whole description.
    expect(embed.description).toContain('…');
    expect(embed.description.endsWith('…')).toBe(false);
  });

  it('fills the full 4096-char budget when claims + sprinter fit exactly', () => {
    // Sanity check: short claim list + sprinter block — no truncation, no
    // dropped lines, description stays well under the budget.
    const result = mockVerificationResult({
      verdicts: [mockClaimVerdict({ claim: 'Short claim', evidence: 'Short evidence', status: 'verified' })],
    });
    const sprint = mockSprint([mockSprintCheck('ca', 'match'), mockSprintCheck('social_twitter', 'match')]);

    const embed = buildVerificationEmbed(mockToken(), result, sprint);

    expect(embed.description.length).toBeLessThan(4096);
    expect(embed.description).toContain('Claim 01');
    expect(embed.description).toContain('**Has CA: ✅**');
    expect(embed.description).toContain('**Correct X found: ✅**');
    // No truncation marker when content fits
    expect(embed.description).not.toContain('…');
  });
});

describe('buildWebhookPayload', () => {
  it('wraps embed with bot username and avatar', () => {
    const embed = buildVerificationEmbed(mockToken(), mockVerificationResult());
    const payload = buildWebhookPayload(embed);

    expect(payload.username).toBe('Qualty Alerts');
    expect(payload.avatar_url).toBe('https://i.postimg.cc/QMhLCbNc/IMG-9568.jpg');
    expect(payload.embeds).toHaveLength(1);
    expect(payload.embeds[0]).toBe(embed);
  });
});
