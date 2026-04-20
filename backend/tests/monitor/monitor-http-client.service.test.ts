import axios from 'axios';

import {
  MonitorHttpClientService,
  PipelineExecutionError,
  PipelineTriggerError,
} from '../../src/monitor/monitor-http-client.service';

jest.mock('axios', () => ({
  create: jest.fn(),
}));

// Store references to mocks created inside the factory
let capturedRetryConfig: any = null;
let mockIsNetworkError: jest.Mock;
let mockIsRetryableError: jest.Mock;

jest.mock('axios-retry', () => {
  const isNetworkError = jest.fn(() => false);
  const isRetryableError = jest.fn(() => false);

  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { mockIsNetworkError: mne, mockIsRetryableError: mre } = (() => ({
    mockIsNetworkError: isNetworkError,
    mockIsRetryableError: isRetryableError,
  }))();

  // Expose to outer scope via module-level variables set after factory runs
  // (can't directly assign due to hoisting, but we can use a side-channel)
  const setup = (_client: unknown, config: any): void => {
    capturedRetryConfig = config;
  };
  setup.isNetworkError = mne;
  setup.isRetryableError = mre;
  setup.exponentialDelay = jest.fn();

  return { __esModule: true, default: setup };
});

const createMocks = () => {
  const mockPost = jest.fn();
  (axios.create as jest.Mock).mockReturnValue({ post: mockPost });
  capturedRetryConfig = null;

  const service = new MonitorHttpClientService();

  // Grab the mock references from the captured config's closure
  if (capturedRetryConfig) {
    const condition = capturedRetryConfig.retryCondition;
    // Test a known network error to extract the mock refs
    if (!mockIsNetworkError) {
      // The mocks are accessible via the axiosRetry default export
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const axiosRetryMock = require('axios-retry').default;
      mockIsNetworkError = axiosRetryMock.isNetworkError;
      mockIsRetryableError = axiosRetryMock.isRetryableError;
    }
  }

  return { service, mockPost };
};

describe('MonitorHttpClientService', () => {
  describe('runPipeline()', () => {
    it('returns the result when pipeline succeeds', async () => {
      const { service, mockPost } = createMocks();
      const result = { domainCheckResult: null, twitterResult: null, verificationResult: null, cacheStatus: 'fresh' };
      mockPost.mockResolvedValue({ data: { success: true, result } });

      const response = await service.runPipeline('addr1', true, false, false);

      expect(response).toEqual(result);
      expect(mockPost).toHaveBeenCalledWith(
        '/api/v1/verifications/addr1/internal?force=true&notifyDiscord=false&triggerSprinter=false',
      );
    });

    it('passes force=false, notifyDiscord=true, triggerSprinter=true in URL', async () => {
      const { service, mockPost } = createMocks();
      mockPost.mockResolvedValue({ data: { success: true, result: {} } });

      await service.runPipeline('addr2', false, true, true);

      expect(mockPost).toHaveBeenCalledWith(
        '/api/v1/verifications/addr2/internal?force=false&notifyDiscord=true&triggerSprinter=true',
      );
    });

    it('throws PipelineExecutionError when success is false with error message', async () => {
      const { service, mockPost } = createMocks();
      mockPost.mockResolvedValue({ data: { success: false, error: 'Token not found' } });

      await expect(service.runPipeline('addr1', true, false, false)).rejects.toThrow(PipelineExecutionError);
      await expect(service.runPipeline('addr1', true, false, false)).rejects.toThrow('Token not found');
    });

    it('throws PipelineExecutionError with default message when no error field', async () => {
      const { service, mockPost } = createMocks();
      mockPost.mockResolvedValue({ data: { success: false } });

      await expect(service.runPipeline('addr1', true, false, false)).rejects.toThrow(
        'Pipeline returned success: false with no error message',
      );
    });

    it('throws PipelineTriggerError when HTTP call fails', async () => {
      const { service, mockPost } = createMocks();
      mockPost.mockRejectedValue(new Error('ECONNREFUSED'));

      await expect(service.runPipeline('addr1', true, false, false)).rejects.toThrow(PipelineTriggerError);
      await expect(service.runPipeline('addr1', true, false, false)).rejects.toThrow(
        'Failed to trigger pipeline for addr1: ECONNREFUSED',
      );
    });

    it('re-throws PipelineExecutionError without wrapping in PipelineTriggerError', async () => {
      const { service, mockPost } = createMocks();
      mockPost.mockResolvedValue({ data: { success: false, error: 'Pipeline logic error' } });

      try {
        await service.runPipeline('addr1', true, false, false);
        fail('Expected an error');
      } catch (error) {
        expect(error).toBeInstanceOf(PipelineExecutionError);
        expect(error).not.toBeInstanceOf(PipelineTriggerError);
      }
    });
  });

  describe('retryCondition', () => {
    it('retries on network errors', () => {
      createMocks();
      mockIsNetworkError.mockReturnValueOnce(true);

      expect(capturedRetryConfig.retryCondition({ code: 'ERR_NETWORK' })).toBe(true);
    });

    it('retries on retryable (5xx) errors', () => {
      createMocks();
      mockIsRetryableError.mockReturnValueOnce(true);

      expect(capturedRetryConfig.retryCondition({ code: 'ERR_BAD_RESPONSE' })).toBe(true);
    });

    it('retries on timeout (ECONNABORTED)', () => {
      createMocks();

      expect(capturedRetryConfig.retryCondition({ code: 'ECONNABORTED' })).toBe(true);
    });

    it('does not retry on other errors', () => {
      createMocks();

      expect(capturedRetryConfig.retryCondition({ code: 'ERR_BAD_REQUEST' })).toBe(false);
    });
  });

  describe('error classes', () => {
    it('PipelineExecutionError has correct name', () => {
      const error = new PipelineExecutionError('test');
      expect(error.name).toBe('PipelineExecutionError');
      expect(error.message).toBe('test');
      expect(error).toBeInstanceOf(Error);
    });

    it('PipelineTriggerError has correct name', () => {
      const error = new PipelineTriggerError('test');
      expect(error.name).toBe('PipelineTriggerError');
      expect(error.message).toBe('test');
      expect(error).toBeInstanceOf(Error);
    });
  });
});
