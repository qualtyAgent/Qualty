import { ReportImageService } from '../../src/services/report-image.service';
import { TokenService } from '../../src/services/token.service';
import { VerificationService } from '../../src/services/verification.service';
import {
  createMockTokenService,
  createMockVerificationService,
  mockToken,
  mockVerificationEntity,
} from '../mocks/factories';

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
    verificationService.findLatest.mockResolvedValue(mockVerificationEntity({ allVerified: false }));

    const result = await service.generateReport('So1anaAddr3ss');

    expect(result).toBeNull();
  });

  it('returns a valid PNG buffer and filename for a completed verification', async () => {
    tokenService.findCached.mockResolvedValue(mockToken({ symbol: 'MYTOKEN' }));
    verificationService.findLatest.mockResolvedValue(mockVerificationEntity({ allVerified: true }));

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
    verificationService.findLatest.mockResolvedValue(mockVerificationEntity({ allVerified: true }));

    const result = await service.generateReport('So1anaAddr3ss');

    expect(result).not.toBeNull();
    // Special chars become dashes, leading/trailing dashes are stripped
    expect(result!.filename).toBe('qualty-report-test-123.png');
  });

  it('handles a missing token image gracefully (letter tile fallback)', async () => {
    // No image URL → the SVG should use the letter tile fallback instead of an <image> element
    tokenService.findCached.mockResolvedValue(mockToken({ symbol: 'NOIMG', image: undefined }));
    verificationService.findLatest.mockResolvedValue(mockVerificationEntity({ allVerified: true }));

    const result = await service.generateReport('So1anaAddr3ss');

    expect(result).not.toBeNull();
    // Should still produce a valid PNG
    const pngMagic = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    expect(result!.buffer.subarray(0, 8)).toEqual(pngMagic);
    expect(result!.filename).toBe('qualty-report-noimg.png');
  });

  it('defaults to "TOKEN" when the symbol is empty', async () => {
    tokenService.findCached.mockResolvedValue(mockToken({ symbol: '' }));
    verificationService.findLatest.mockResolvedValue(mockVerificationEntity({ allVerified: true }));

    const result = await service.generateReport('So1anaAddr3ss');

    expect(result).not.toBeNull();
    expect(result!.filename).toBe('qualty-report-token.png');
  });
});
