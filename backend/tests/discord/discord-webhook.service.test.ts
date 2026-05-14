import { DiscordWebhookService } from '../../src/discord/discord-webhook.service';
import { CONFIG } from '../../src/config';
import { createMockTokenService, mockToken, mockVerificationResult } from '../mocks/factories';

// Mock axios — return a controllable instance from create()
const mockPost = jest.fn().mockResolvedValue({ status: 204 });
jest.mock('axios', () => ({ create: jest.fn(() => ({ post: mockPost })) }));

// Capture the retryCondition callback passed to axiosRetry
let capturedRetryCondition: (error: any) => boolean;
jest.mock('axios-retry', () =>
  jest.fn((_client: unknown, opts: { retryCondition: (error: any) => boolean }) => {
    capturedRetryCondition = opts.retryCondition;
  }),
);

describe('DiscordWebhookService', () => {
  const mockTokenService = createMockTokenService();
  let service: DiscordWebhookService;
  let originalWebhookUrl: string | undefined;
  let originalAlertWebhookUrl: string | undefined;

  beforeEach(() => {
    jest.clearAllMocks();
    originalWebhookUrl = CONFIG.discord.webhookUrl;
    originalAlertWebhookUrl = CONFIG.discord.alertWebhookUrl;
    CONFIG.discord.webhookUrl = 'https://discord.com/api/webhooks/test/token';
    CONFIG.discord.alertWebhookUrl = 'https://discord.com/api/webhooks/alerts/token';
    service = new DiscordWebhookService(mockTokenService as any);
  });

  afterEach(() => {
    CONFIG.discord.webhookUrl = originalWebhookUrl;
    CONFIG.discord.alertWebhookUrl = originalAlertWebhookUrl;
  });

  describe('sendVerificationNotification', () => {
    it('sends an embed when webhook URL is configured and token exists', async () => {
      mockTokenService.findCached.mockResolvedValue(mockToken());

      await service.sendVerificationNotification('So1anaAddr3ss', mockVerificationResult());

      expect(mockTokenService.findCached).toHaveBeenCalledWith('So1anaAddr3ss');
      expect(mockPost).toHaveBeenCalledWith(
        'https://discord.com/api/webhooks/test/token',
        expect.objectContaining({
          username: 'Qualty Alerts',
          avatar_url: expect.any(String),
          embeds: expect.arrayContaining([
            expect.objectContaining({
              title: 'TEST | TestToken',
              description: expect.any(String),
              color: expect.any(Number),
              fields: expect.any(Array),
              timestamp: expect.any(String),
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

  describe('sendServiceAlert', () => {
    it('posts a minimal red embed to the alert webhook when configured', async () => {
      await service.sendServiceAlert('SocialData outage detected', 'Refill credits to recover.');

      expect(mockPost).toHaveBeenCalledWith(
        'https://discord.com/api/webhooks/alerts/token',
        expect.objectContaining({
          embeds: expect.arrayContaining([
            expect.objectContaining({
              title: 'SocialData outage detected',
              description: 'Refill credits to recover.',
              color: 0xef4444,
              fields: [],
              timestamp: expect.any(String),
            }),
          ]),
        }),
      );
      // Token-fetching webhook should be untouched
      expect(mockTokenService.findCached).not.toHaveBeenCalled();

      // Regression guard: Discord rejects embeds with empty-string `url` fields,
      // so `buildServiceAlertEmbed` deliberately omits the property entirely.
      const sentEmbed = mockPost.mock.calls[0][1].embeds[0];
      expect(sentEmbed).not.toHaveProperty('url');
    });

    it('skips silently when DISCORD_ALERT_WEBHOOK_URL is not configured', async () => {
      CONFIG.discord.alertWebhookUrl = undefined;

      await service.sendServiceAlert('SocialData outage detected', 'whatever');

      expect(mockPost).not.toHaveBeenCalled();
    });

    it('catches HTTP errors without throwing', async () => {
      mockPost.mockRejectedValueOnce(new Error('Discord 500'));

      await expect(service.sendServiceAlert('Outage', 'desc')).resolves.toBeUndefined();
    });

    it('catches non-Error thrown values without throwing (e.g. a raw string)', async () => {
      mockPost.mockRejectedValueOnce('socket hang up');

      await expect(service.sendServiceAlert('Outage', 'desc')).resolves.toBeUndefined();
    });
  });

  describe('retry policy', () => {
    it('retries on 429 rate limit', () => {
      expect(capturedRetryCondition({ response: { status: 429 } })).toBe(true);
    });

    it('retries on 5xx server errors', () => {
      expect(capturedRetryCondition({ response: { status: 500 } })).toBe(true);
      expect(capturedRetryCondition({ response: { status: 502 } })).toBe(true);
      expect(capturedRetryCondition({ response: { status: 503 } })).toBe(true);
    });

    it('does not retry on network errors (no response)', () => {
      expect(capturedRetryCondition({ code: 'ECONNRESET' })).toBe(false);
      expect(capturedRetryCondition({})).toBe(false);
    });

    it('does not retry on 4xx client errors', () => {
      expect(capturedRetryCondition({ response: { status: 400 } })).toBe(false);
      expect(capturedRetryCondition({ response: { status: 401 } })).toBe(false);
      expect(capturedRetryCondition({ response: { status: 404 } })).toBe(false);
    });
  });
});
