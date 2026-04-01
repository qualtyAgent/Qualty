import { TokenService } from '../../src/token/token.service';
import { ExtractionStatus } from '../../src/types/token';
import { createMockTokenRepository, mockToken, mockTokenRow, mockTwitterProfile } from '../mocks/factories';

describe('TokenService', () => {
  const createService = () => {
    const tokenRepository = createMockTokenRepository();
    const service = new TokenService(tokenRepository);
    return { service, tokenRepository };
  };

  // ============================
  // findCached()
  // ============================

  describe('findCached()', () => {
    test('returns Token when row exists', async () => {
      const { service, tokenRepository } = createService();
      tokenRepository.findByAddress.mockResolvedValue(mockTokenRow());

      const result = await service.findCached('addr123');

      expect(result).not.toBeNull();
      expect(result!.address).toBe('So1anaAddr3ss');
      expect(tokenRepository.findByAddress).toHaveBeenCalledWith('addr123');
    });

    test('returns null when row not found', async () => {
      const { service, tokenRepository } = createService();
      tokenRepository.findByAddress.mockResolvedValue(null);

      const result = await service.findCached('missing');

      expect(result).toBeNull();
    });
  });

  // ============================
  // save()
  // ============================

  describe('save()', () => {
    test('delegates to tokenRepository.saveToken', async () => {
      const { service, tokenRepository } = createService();
      const token = mockToken();

      await service.save(token);

      expect(tokenRepository.saveToken).toHaveBeenCalledWith(token);
    });
  });

  // ============================
  // saveMonitoredToken()
  // ============================

  describe('saveMonitoredToken()', () => {
    test('delegates to tokenRepository.saveMonitoredToken', async () => {
      const { service, tokenRepository } = createService();
      const data = { address: 'mint1', symbol: 'TKN', name: 'Token' };

      await service.saveMonitoredToken(data);

      expect(tokenRepository.saveMonitoredToken).toHaveBeenCalledWith(data);
    });
  });

  // ============================
  // getTwitterProfile()
  // ============================

  describe('getTwitterProfile()', () => {
    test('returns profile when row has twitter data', async () => {
      const { service, tokenRepository } = createService();
      tokenRepository.findByAddress.mockResolvedValue(mockTokenRow());

      const result = await service.getTwitterProfile('addr123');

      expect(result).not.toBeNull();
      expect(result!.handle).toBe('testtoken');
    });

    test('returns null when row not found', async () => {
      const { service, tokenRepository } = createService();
      tokenRepository.findByAddress.mockResolvedValue(null);

      const result = await service.getTwitterProfile('missing');

      expect(result).toBeNull();
    });

    test('returns null when row has no twitterHandle', async () => {
      const { service, tokenRepository } = createService();
      tokenRepository.findByAddress.mockResolvedValue(mockTokenRow({ twitterHandle: null }));

      const result = await service.getTwitterProfile('addr123');

      expect(result).toBeNull();
    });
  });

  // ============================
  // updateTwitterProfile()
  // ============================

  describe('updateTwitterProfile()', () => {
    test('delegates to tokenRepository.updateTwitterProfile', async () => {
      const { service, tokenRepository } = createService();
      const profile = mockTwitterProfile();

      await service.updateTwitterProfile('addr123', profile);

      expect(tokenRepository.updateTwitterProfile).toHaveBeenCalledWith('addr123', profile);
    });
  });

  // ============================
  // updateExtractionStatus()
  // ============================

  describe('updateExtractionStatus()', () => {
    test('delegates to tokenRepository.updateExtractionStatus', async () => {
      const { service, tokenRepository } = createService();

      await service.updateExtractionStatus('addr123', ExtractionStatus.NoClaims);

      expect(tokenRepository.updateExtractionStatus).toHaveBeenCalledWith('addr123', ExtractionStatus.NoClaims);
    });
  });
});
