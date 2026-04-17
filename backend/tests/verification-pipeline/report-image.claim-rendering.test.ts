import type { ClaimRow, ClaimVerdictWithClaim } from '../../src/claim/claim.converters';
import {
  createMockTokenService,
  createMockVerificationService,
  mockToken,
  mockVerificationResult,
  mockVerificationWithVerdicts,
} from '../mocks/factories';
import { TokenService } from '../../src/token/token.service';
import { VerificationService } from '../../src/verification/verification.service';

// ====================================================================
// Capture the SVG string that the service passes to resvg-js so we can
// assert on claim text rendering without decoding the PNG output.
// ====================================================================
const capturedSvgs: string[] = [];

jest.mock('@resvg/resvg-js', () => ({
  Resvg: class {
    constructor(svg: string) {
      capturedSvgs.push(svg);
    }
    render() {
      // 1x1 transparent PNG — enough to satisfy the service's return contract.
      return {
        asPng: () =>
          Buffer.from(
            'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
            'base64',
          ),
      };
    }
  },
}));

/** Factory: claim verdict whose `claim.claim` row field holds the given text. */
const verdictWithClaim = (claim: string, position = 0): ClaimVerdictWithClaim =>
  ({
    id: 100 + position,
    status: 'verified',
    evidence: 'Test evidence',
    reasonCode: 'REAL_OUTPUT_OBSERVED',
    confidence: 0.9,
    claimId: position + 1,
    verificationId: 1,
    claim: {
      id: position + 1,
      position,
      claim,
      passCondition: 'Test condition',
      platform: 'web',
      lanes: ['ui'],
      tokenAddress: 'So1anaAddr3ss',
      createdAt: new Date('2025-01-01'),
      updatedAt: new Date('2025-01-01'),
    } as ClaimRow,
    createdAt: new Date('2025-01-01'),
    updatedAt: new Date('2025-01-01'),
  }) as ClaimVerdictWithClaim;

/** Extract each claim row's rendered text by joining its `<tspan>` contents with a space. */
const extractClaimTexts = (svg: string): string[] => {
  const blocks = [...svg.matchAll(/<text[^>]*class="claim"[^>]*>([\s\S]*?)<\/text>/g)];
  return blocks.map((block) => {
    const tspans = [...block[1].matchAll(/<tspan[^>]*>([\s\S]*?)<\/tspan>/g)];
    return tspans.map((t) => t[1].trim()).join(' ');
  });
};

/** Count `<tspan ...>` occurrences inside the Nth (0-indexed) `<text class="claim">` block. */
const countClaimTspans = (svg: string, rowIndex = 0): number => {
  const blocks = [...svg.matchAll(/<text[^>]*class="claim"[^>]*>([\s\S]*?)<\/text>/g)];
  if (!blocks[rowIndex]) return 0;
  return (blocks[rowIndex][1].match(/<tspan\b/g) ?? []).length;
};

describe('ReportImageService — claim text rendering', () => {
  let service: import('../../src/verification-pipeline/report-image.service').ReportImageService;
  let tokenService: jest.Mocked<TokenService>;
  let verificationService: jest.Mocked<VerificationService>;

  beforeEach(async () => {
    capturedSvgs.length = 0;
    tokenService = createMockTokenService();
    verificationService = createMockVerificationService();
    // Import lazily so the jest.mock above is applied.
    const { ReportImageService } = await import('../../src/verification-pipeline/report-image.service');
    service = new ReportImageService(tokenService, verificationService);
  });

  it('renders the verdict claim text verbatim — not "UTILITY N"', async () => {
    tokenService.findCached.mockResolvedValue(mockToken({ symbol: 'TEST' }));
    verificationService.findLatest.mockResolvedValue(
      mockVerificationWithVerdicts({
        claimVerdicts: [verdictWithClaim('Swap tokens instantly', 0), verdictWithClaim('Earn yield on deposits', 1)],
        metadata: mockVerificationResult().metadata,
      }),
    );

    const result = await service.generateReport('So1anaAddr3ss');

    expect(result).not.toBeNull();
    expect(capturedSvgs).toHaveLength(1);
    const texts = extractClaimTexts(capturedSvgs[0]);
    // Claim text is uppercased in JS (resvg-js doesn't apply CSS text-transform).
    expect(texts).toEqual(['SWAP TOKENS INSTANTLY', 'EARN YIELD ON DEPOSITS']);
    // The old behavior must not come back.
    expect(capturedSvgs[0]).not.toMatch(/UTILITY 1\b/);
    expect(capturedSvgs[0]).not.toMatch(/UTILITY 2\b/);
  });

  it('escapes XML-unsafe characters in claim text', async () => {
    tokenService.findCached.mockResolvedValue(mockToken({ symbol: 'TEST' }));
    verificationService.findLatest.mockResolvedValue(
      mockVerificationWithVerdicts({
        claimVerdicts: [verdictWithClaim('Supports <script> & "quoted" tokens', 0)],
        metadata: mockVerificationResult().metadata,
      }),
    );

    await service.generateReport('So1anaAddr3ss');

    const svg = capturedSvgs[0];
    expect(svg).toContain('&lt;SCRIPT&gt;');
    expect(svg).toContain('&amp;');
    expect(svg).toContain('&quot;QUOTED&quot;');
    // Raw angle brackets from the claim must not leak into the markup.
    expect(svg).not.toContain('<script>');
  });

  it('wraps a long claim onto a second line (two tspans in the claim text block)', async () => {
    tokenService.findCached.mockResolvedValue(mockToken({ symbol: 'TEST' }));
    verificationService.findLatest.mockResolvedValue(
      mockVerificationWithVerdicts({
        // 60+ chars — cannot fit on a single line at any font size in the search range.
        claimVerdicts: [verdictWithClaim('Integrates deeply with Raydium for instant token swaps across pools', 0)],
        metadata: mockVerificationResult().metadata,
      }),
    );

    await service.generateReport('So1anaAddr3ss');

    const svg = capturedSvgs[0];
    expect(countClaimTspans(svg)).toBe(2);
  });

  it('renders short claims on a single line (one tspan)', async () => {
    tokenService.findCached.mockResolvedValue(mockToken({ symbol: 'TEST' }));
    verificationService.findLatest.mockResolvedValue(
      mockVerificationWithVerdicts({
        claimVerdicts: [verdictWithClaim('Swap', 0)],
        metadata: mockVerificationResult().metadata,
      }),
    );

    await service.generateReport('So1anaAddr3ss');

    const svg = capturedSvgs[0];
    expect(countClaimTspans(svg)).toBe(1);
  });

  it('truncates pathologically long claims with an ellipsis on the last line', async () => {
    tokenService.findCached.mockResolvedValue(mockToken({ symbol: 'TEST' }));
    verificationService.findLatest.mockResolvedValue(
      mockVerificationWithVerdicts({
        claimVerdicts: [
          verdictWithClaim(
            'Integrates deeply with Raydium Orca Jupiter Meteora Phoenix Lifinity and every other DEX on Solana plus cross chain bridges to Ethereum and Base and Polygon and Arbitrum',
            0,
          ),
        ],
        metadata: mockVerificationResult().metadata,
      }),
    );

    await service.generateReport('So1anaAddr3ss');

    const svg = capturedSvgs[0];
    // Ellipsis character is what the truncate helper appends when text won't fit.
    expect(extractClaimTexts(svg)[0]).toContain('…');
    // Still capped at two lines.
    expect(countClaimTspans(svg)).toBe(2);
  });

  it('renders "NO CLAIMS AVAILABLE" when the verification has zero verdicts', async () => {
    tokenService.findCached.mockResolvedValue(mockToken({ symbol: 'TEST' }));
    verificationService.findLatest.mockResolvedValue(
      mockVerificationWithVerdicts({ claimVerdicts: [], metadata: mockVerificationResult().metadata }),
    );

    await service.generateReport('So1anaAddr3ss');

    expect(extractClaimTexts(capturedSvgs[0])).toEqual(['NO CLAIMS AVAILABLE']);
  });
});
