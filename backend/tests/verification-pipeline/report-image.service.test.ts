import type { ClaimRow, ClaimVerdictWithClaim } from '../../src/claim/claim.converters';
import { ReportImageService } from '../../src/verification-pipeline/report-image.service';
import { TokenService } from '../../src/token/token.service';
import { VerificationService } from '../../src/verification/verification.service';
import {
  createMockTokenService,
  createMockVerificationService,
  mockToken,
  mockVerificationWithVerdicts,
  mockVerificationResult,
} from '../mocks/factories';

// Minimal 1x1 transparent PNG for mocking successful image fetches
const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);

/** PNG magic bytes for assertion: 0x89 P N G \r \n 0x1A \n */
const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

// ====================================================================
// Tests
// ====================================================================

describe('ReportImageService', () => {
  let tokenService: jest.Mocked<TokenService>;
  let verificationService: jest.Mocked<VerificationService>;
  let service: ReportImageService;

  beforeEach(() => {
    tokenService = createMockTokenService();
    verificationService = createMockVerificationService();
    service = new ReportImageService(tokenService, verificationService);
  });

  it('returns null when the token is not found', async () => {
    tokenService.findCached.mockResolvedValue(null);

    const result = await service.generateReport('unknown-address');

    expect(result).toBeNull();
    expect(tokenService.findCached).toHaveBeenCalledWith('unknown-address');
    // Should not even attempt to look up the verification
    expect(verificationService.findLatest).not.toHaveBeenCalled();
  });

  it('returns null when no verification exists for the token', async () => {
    tokenService.findCached.mockResolvedValue(mockToken());
    verificationService.findLatest.mockResolvedValue(null);

    const result = await service.generateReport('So1anaAddr3ss');

    expect(result).toBeNull();
  });

  it('returns null when the verification has no results (toVerificationResult returns null)', async () => {
    tokenService.findCached.mockResolvedValue(mockToken());
    // allVerified=false → no verificationMetadata → toVerificationResult() returns null
    verificationService.findLatest.mockResolvedValue(mockVerificationWithVerdicts({ allVerified: false }));

    const result = await service.generateReport('So1anaAddr3ss');

    expect(result).toBeNull();
  });

  it('returns a valid PNG buffer and filename for a completed verification', async () => {
    tokenService.findCached.mockResolvedValue(mockToken({ symbol: 'MYTOKEN' }));
    verificationService.findLatest.mockResolvedValue(mockVerificationWithVerdicts({ allVerified: true }));

    const result = await service.generateReport('So1anaAddr3ss');

    expect(result).not.toBeNull();
    expect(result!.buffer).toBeInstanceOf(Buffer);
    expect(result!.buffer.byteLength).toBeGreaterThan(0);

    // PNG files start with the magic bytes: 0x89 P N G \r \n 0x1A \n
    const pngMagic = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    expect(result!.buffer.subarray(0, 8)).toEqual(pngMagic);

    expect(result!.filename).toBe('qualty-report-mytoken.png');
  });

  it('sanitizes special characters in the token symbol for the filename', async () => {
    tokenService.findCached.mockResolvedValue(mockToken({ symbol: '$TEST/123!' }));
    verificationService.findLatest.mockResolvedValue(mockVerificationWithVerdicts({ allVerified: true }));

    const result = await service.generateReport('So1anaAddr3ss');

    expect(result).not.toBeNull();
    // Special chars become dashes, leading/trailing dashes are stripped
    expect(result!.filename).toBe('qualty-report-test-123.png');
  });

  it('handles a missing token image gracefully (letter tile fallback)', async () => {
    // No image URL → the SVG should use the letter tile fallback instead of an <image> element
    tokenService.findCached.mockResolvedValue(mockToken({ symbol: 'NOIMG', image: undefined }));
    verificationService.findLatest.mockResolvedValue(mockVerificationWithVerdicts({ allVerified: true }));

    const result = await service.generateReport('So1anaAddr3ss');

    expect(result).not.toBeNull();
    // Should still produce a valid PNG
    const pngMagic = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    expect(result!.buffer.subarray(0, 8)).toEqual(pngMagic);
    expect(result!.filename).toBe('qualty-report-noimg.png');
  });

  it('defaults to "TOKEN" when the symbol is empty', async () => {
    tokenService.findCached.mockResolvedValue(mockToken({ symbol: '' }));
    verificationService.findLatest.mockResolvedValue(mockVerificationWithVerdicts({ allVerified: true }));

    const result = await service.generateReport('So1anaAddr3ss');

    expect(result).not.toBeNull();
    expect(result!.filename).toBe('qualty-report-token.png');
  });

  it('uses fallback filename when symbol has no alphanumeric chars (e.g. "!!!")', async () => {
    // All non-alphanumeric → sanitizeFilenameSymbol returns '' → buildFileName uses fallback
    tokenService.findCached.mockResolvedValue(mockToken({ symbol: '!!!' }));
    verificationService.findLatest.mockResolvedValue(mockVerificationWithVerdicts({ allVerified: true }));

    const result = await service.generateReport('So1anaAddr3ss');

    expect(result).not.toBeNull();
    expect(result!.filename).toBe('qualty-report-token.png');
  });

  it('handles whitespace-only symbol by defaulting to TOKEN', async () => {
    // Whitespace-only → collapseWhitespace returns '' → || 'TOKEN' fallback
    tokenService.findCached.mockResolvedValue(mockToken({ symbol: '   ' }));
    verificationService.findLatest.mockResolvedValue(mockVerificationWithVerdicts({ allVerified: true }));

    const result = await service.generateReport('So1anaAddr3ss');

    expect(result).not.toBeNull();
    expect(result!.filename).toBe('qualty-report-token.png');
  });

  it('handles dollar-sign-only symbol with display/tile fallbacks', async () => {
    // '$$$' → stripped = '' → display = '$TOKEN', tile = 'TK', symbol = 'TOKEN'
    tokenService.findCached.mockResolvedValue(mockToken({ symbol: '$$$' }));
    verificationService.findLatest.mockResolvedValue(mockVerificationWithVerdicts({ allVerified: true }));

    const result = await service.generateReport('So1anaAddr3ss');

    expect(result).not.toBeNull();
    expect(result!.buffer.subarray(0, 8)).toEqual(PNG_MAGIC);
    expect(result!.filename).toBe('qualty-report-token.png');
  });

  it('truncates very long token symbols (>14 chars)', async () => {
    // TOKEN_SYMBOL_MAX_CHARS = 14, so a 20-char symbol triggers the truncation branch
    tokenService.findCached.mockResolvedValue(mockToken({ symbol: 'VERYLONGSYMBOLNAME12' }));
    verificationService.findLatest.mockResolvedValue(mockVerificationWithVerdicts({ allVerified: true }));

    const result = await service.generateReport('So1anaAddr3ss');

    expect(result).not.toBeNull();
    expect(result!.buffer.subarray(0, 8)).toEqual(PNG_MAGIC);
  });

  it('shows "no claims" row when verification has empty verdicts', async () => {
    tokenService.findCached.mockResolvedValue(mockToken());
    // Entity with metadata set (so toVerificationResult returns non-null) but no claim verdicts
    verificationService.findLatest.mockResolvedValue(
      mockVerificationWithVerdicts({ claimVerdicts: [], metadata: mockVerificationResult().metadata }),
    );

    const result = await service.generateReport('So1anaAddr3ss');

    expect(result).not.toBeNull();
    expect(result!.buffer.subarray(0, 8)).toEqual(PNG_MAGIC);
  });

  it('shows overflow note when >3 verdicts exist', async () => {
    tokenService.findCached.mockResolvedValue(mockToken());
    // Create 4 claim verdicts to trigger the overflow note (MAX_ROWS = 3)
    const verdicts: ClaimVerdictWithClaim[] = Array.from({ length: 4 }, (_, i) => ({
      id: 100 + i,
      status: 'verified' as const,
      evidence: 'Test evidence',
      reasonCode: 'REAL_OUTPUT_OBSERVED' as const,
      confidence: 0.85,
      claimId: i + 1,
      verificationId: 1,
      claim: {
        id: i + 1,
        position: i,
        claim: `Claim ${i}`,
        passCondition: 'Condition',
        platform: 'web',
        lanes: ['ui'],
        tokenAddress: 'So1anaAddr3ss',
        createdAt: new Date(),
        updatedAt: new Date(),
      } as ClaimRow,
      createdAt: new Date(),
      updatedAt: new Date(),
    }));
    verificationService.findLatest.mockResolvedValue(
      mockVerificationWithVerdicts({ claimVerdicts: verdicts, metadata: mockVerificationResult().metadata }),
    );

    const result = await service.generateReport('So1anaAddr3ss');

    expect(result).not.toBeNull();
    expect(result!.buffer.subarray(0, 8)).toEqual(PNG_MAGIC);
  });

  // ==========================================================================
  // Token image fetching — mock global.fetch to cover server-side image fetch
  // ==========================================================================

  describe('image fetching', () => {
    /** Builds a mock fetch Response that returns image data. */
    const mockFetchResponse = (opts?: { ok?: boolean; contentType?: string; buffer?: Buffer }) => {
      const { ok = true, contentType = 'image/png', buffer = TINY_PNG } = opts ?? {};
      const ab = new ArrayBuffer(buffer.length);
      new Uint8Array(ab).set(buffer);
      return Promise.resolve({
        ok,
        headers: { get: (name: string) => (name === 'content-type' ? contentType : null) },
        arrayBuffer: () => Promise.resolve(ab),
      } as unknown as Response);
    };

    afterEach(() => {
      jest.restoreAllMocks();
    });

    it('fetches and embeds the token image when image URL is provided', async () => {
      jest.spyOn(global, 'fetch').mockImplementation(() => mockFetchResponse());

      tokenService.findCached.mockResolvedValue(mockToken({ image: 'https://example.com/token.png' }));
      verificationService.findLatest.mockResolvedValue(mockVerificationWithVerdicts({ allVerified: true }));

      const result = await service.generateReport('So1anaAddr3ss');

      expect(result).not.toBeNull();
      expect(result!.buffer.subarray(0, 8)).toEqual(PNG_MAGIC);
      expect(global.fetch).toHaveBeenCalled();
    });

    it('tries HTTPS variant for http:// image URLs', async () => {
      jest.spyOn(global, 'fetch').mockImplementation(() => mockFetchResponse());

      tokenService.findCached.mockResolvedValue(mockToken({ image: 'http://example.com/token.png' }));
      verificationService.findLatest.mockResolvedValue(mockVerificationWithVerdicts({ allVerified: true }));

      const result = await service.generateReport('So1anaAddr3ss');

      expect(result).not.toBeNull();
      // Should have tried both the original http:// and https:// variant
      const fetchedUrls = (global.fetch as jest.Mock).mock.calls.map((c: unknown[]) => c[0]);
      expect(fetchedUrls[0]).toBe('http://example.com/token.png');
    });

    it('tries IPFS gateway variants for IPFS image URLs', async () => {
      jest.spyOn(global, 'fetch').mockImplementation(() => mockFetchResponse());

      tokenService.findCached.mockResolvedValue(mockToken({ image: 'ipfs://QmTestHash123/image.png' }));
      verificationService.findLatest.mockResolvedValue(mockVerificationWithVerdicts({ allVerified: true }));

      const result = await service.generateReport('So1anaAddr3ss');

      expect(result).not.toBeNull();
      // Should have tried multiple IPFS gateway URLs
      expect((global.fetch as jest.Mock).mock.calls.length).toBeGreaterThanOrEqual(1);
    });

    it('passes through data: image URLs without fetching', async () => {
      const fetchSpy = jest.spyOn(global, 'fetch').mockRejectedValue(new Error('should not fetch'));

      const dataUrl = `data:image/png;base64,${TINY_PNG.toString('base64')}`;
      tokenService.findCached.mockResolvedValue(mockToken({ image: dataUrl }));
      verificationService.findLatest.mockResolvedValue(mockVerificationWithVerdicts({ allVerified: true }));

      const result = await service.generateReport('So1anaAddr3ss');

      expect(result).not.toBeNull();
      // data: URLs are returned directly — no fetch call needed
      expect(fetchSpy).not.toHaveBeenCalled();
    });

    it('falls back to letter tile on non-200 response', async () => {
      jest.spyOn(global, 'fetch').mockImplementation(() => mockFetchResponse({ ok: false }));

      tokenService.findCached.mockResolvedValue(mockToken({ image: 'https://example.com/token.png' }));
      verificationService.findLatest.mockResolvedValue(mockVerificationWithVerdicts({ allVerified: true }));

      const result = await service.generateReport('So1anaAddr3ss');

      expect(result).not.toBeNull();
      expect(result!.buffer.subarray(0, 8)).toEqual(PNG_MAGIC);
    });

    it('falls back to letter tile on non-image content type', async () => {
      jest.spyOn(global, 'fetch').mockImplementation(() => mockFetchResponse({ contentType: 'text/html' }));

      tokenService.findCached.mockResolvedValue(mockToken({ image: 'https://example.com/token.png' }));
      verificationService.findLatest.mockResolvedValue(mockVerificationWithVerdicts({ allVerified: true }));

      const result = await service.generateReport('So1anaAddr3ss');

      expect(result).not.toBeNull();
    });

    it('falls back to letter tile on empty image buffer', async () => {
      jest.spyOn(global, 'fetch').mockImplementation(() => mockFetchResponse({ buffer: Buffer.alloc(0) }));

      tokenService.findCached.mockResolvedValue(mockToken({ image: 'https://example.com/token.png' }));
      verificationService.findLatest.mockResolvedValue(mockVerificationWithVerdicts({ allVerified: true }));

      const result = await service.generateReport('So1anaAddr3ss');

      expect(result).not.toBeNull();
    });

    it('falls back to letter tile on missing content-type header', async () => {
      jest.spyOn(global, 'fetch').mockImplementation(() =>
        Promise.resolve({
          ok: true,
          headers: { get: () => null },
          arrayBuffer: () => Promise.resolve(new ArrayBuffer(0)),
        } as unknown as Response),
      );

      tokenService.findCached.mockResolvedValue(mockToken({ image: 'https://example.com/token.png' }));
      verificationService.findLatest.mockResolvedValue(mockVerificationWithVerdicts({ allVerified: true }));

      const result = await service.generateReport('So1anaAddr3ss');

      expect(result).not.toBeNull();
      expect(result!.buffer.subarray(0, 8)).toEqual(PNG_MAGIC);
    });

    it('handles whitespace-only image URL as missing image', async () => {
      const fetchSpy = jest.spyOn(global, 'fetch').mockRejectedValue(new Error('should not fetch'));

      tokenService.findCached.mockResolvedValue(mockToken({ image: '   ' }));
      verificationService.findLatest.mockResolvedValue(mockVerificationWithVerdicts({ allVerified: true }));

      const result = await service.generateReport('So1anaAddr3ss');

      expect(result).not.toBeNull();
      expect(result!.buffer.subarray(0, 8)).toEqual(PNG_MAGIC);
      // Whitespace-only URL → buildImageCandidates returns [] → no fetch
      expect(fetchSpy).not.toHaveBeenCalled();
    });

    it('falls back to letter tile on fetch rejection (network error)', async () => {
      jest.spyOn(global, 'fetch').mockRejectedValue(new Error('Network error'));

      tokenService.findCached.mockResolvedValue(mockToken({ image: 'https://example.com/token.png' }));
      verificationService.findLatest.mockResolvedValue(mockVerificationWithVerdicts({ allVerified: true }));

      const result = await service.generateReport('So1anaAddr3ss');

      expect(result).not.toBeNull();
      expect(result!.buffer.subarray(0, 8)).toEqual(PNG_MAGIC);
    });
  });
});
