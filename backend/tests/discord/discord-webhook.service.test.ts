import { DiscordWebhookService } from '../../src/discord/discord-webhook.service';
import { CONFIG } from '../../src/config';
import { createMockTokenService, mockToken, mockVerificationResult } from '../mocks/factories';

// Mock axios — return a controllable instance from create()
const mockPost = jest.fn().mockResolvedValue({ status: 204 });
jest.mock('axios', () => ({ create: jest.fn(() => ({ post: mockPost })) }));
jest.mock('axios-retry', () => jest.fn());

describe('DiscordWebhookService', () => {
  const mockTokenService = createMockTokenService();
  let service: DiscordWebhookService;
  let originalWebhookUrl: string | undefined;

  beforeEach(() => {
    jest.clearAllMocks();
    originalWebhookUrl = CONFIG.discord.webhookUrl;
    CONFIG.discord.webhookUrl = 'https://discord.com/api/webhooks/test/token';
    service = new DiscordWebhookService(mockTokenService as any);
  });

  afterEach(() => {
    CONFIG.discord.webhookUrl = originalWebhookUrl;
  });

  describe('sendVerificationNotification', () => {
    it('sends an embed when webhook URL is configured and token exists', async () => {
      mockTokenService.findCached.mockResolvedValue(mockToken());

      await service.sendVerificationNotification('So1anaAddr3ss', mockVerificationResult());

      expect(mockTokenService.findCached).toHaveBeenCalledWith('So1anaAddr3ss');
      expect(mockPost).toHaveBeenCalledWith(
        'https://discord.com/api/webhooks/test/token',
        expect.objectContaining({
          embeds: expect.arrayContaining([
            expect.objectContaining({
              title: 'TEST | TestToken',
              description: expect.any(String),
              color: expect.any(Number),
            }),
          ]),
        }),
      );
    });

    it('skips when webhook URL is not configured', async () => {
      CONFIG.discord.webhookUrl = undefined;

      await service.sendVerificationNotification('So1anaAddr3ss', mockVerificationResult());

      expect(mockTokenService.findCached).not.toHaveBeenCalled();
      expect(mockPost).not.toHaveBeenCalled();
    });

    it('logs warning and skips when token is not found', async () => {
      mockTokenService.findCached.mockResolvedValue(null);

      await service.sendVerificationNotification('unknown-address', mockVerificationResult());

      expect(mockTokenService.findCached).toHaveBeenCalledWith('unknown-address');
      expect(mockPost).not.toHaveBeenCalled();
    });

    it('catches and logs errors without throwing', async () => {
      mockTokenService.findCached.mockRejectedValue(new Error('DB connection failed'));

      await expect(
        service.sendVerificationNotification('So1anaAddr3ss', mockVerificationResult()),
      ).resolves.toBeUndefined();
    });

    it('catches HTTP errors without throwing', async () => {
      mockTokenService.findCached.mockResolvedValue(mockToken());
      mockPost.mockRejectedValueOnce(new Error('Request failed with status 500'));

      await expect(
        service.sendVerificationNotification('So1anaAddr3ss', mockVerificationResult()),
      ).resolves.toBeUndefined();
    });

    it('catches non-Error thrown values without throwing', async () => {
      mockTokenService.findCached.mockRejectedValue('string error');

      await expect(
        service.sendVerificationNotification('So1anaAddr3ss', mockVerificationResult()),
      ).resolves.toBeUndefined();
    });
  });

  describe('sendTest', () => {
    it('sends a test embed with mock data', async () => {
      await service.sendTest();

      expect(mockPost).toHaveBeenCalledWith(
        'https://discord.com/api/webhooks/test/token',
        expect.objectContaining({
          embeds: expect.arrayContaining([
            expect.objectContaining({
              title: 'EXAMPLE | ExampleToken',
            }),
          ]),
        }),
      );
    });

    it('throws when webhook URL is not configured', async () => {
      CONFIG.discord.webhookUrl = undefined;

      await expect(service.sendTest()).rejects.toThrow('DISCORD_WEBHOOK_URL is not configured');
    });
  });
});
