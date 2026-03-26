import { MonitorPubSubService } from '../../src/monitor/monitor-pubsub.service';
import { MONITOR_BROADCAST_CHANNEL } from '../../src/types/monitor';

// Mock CONFIG before importing the service (module-level read in source)
jest.mock('../../src/config', () => ({
  CONFIG: {
    monitor: { enabled: true },
  },
}));

const mockSubscriber = {
  subscribe: jest.fn().mockResolvedValue(undefined),
  on: jest.fn(),
  unsubscribe: jest.fn().mockResolvedValue(undefined),
  disconnect: jest.fn(),
};

const createMocks = () => {
  const valkey = {
    createClient: jest.fn().mockReturnValue(mockSubscriber),
    publish: jest.fn().mockResolvedValue(undefined),
  };

  const service = new MonitorPubSubService(valkey as any);

  return { service, valkey };
};

describe('MonitorPubSubService', () => {
  beforeEach(() => {
    mockSubscriber.subscribe.mockClear();
    mockSubscriber.on.mockClear();
    mockSubscriber.unsubscribe.mockClear();
    mockSubscriber.disconnect.mockClear();
  });

  describe('onModuleInit', () => {
    it('subscribes to broadcast channel', async () => {
      const { service } = createMocks();

      await service.onModuleInit();

      expect(mockSubscriber.subscribe).toHaveBeenCalledWith(MONITOR_BROADCAST_CHANNEL);
      expect(mockSubscriber.on).toHaveBeenCalledWith('message', expect.any(Function));

      await service.onModuleDestroy();
    });
  });

  describe('onBroadcast', () => {
    it('invokes callback with parsed JSON on message event', async () => {
      const { service } = createMocks();
      await service.onModuleInit();

      const broadcastCallback = jest.fn();
      service.onBroadcast(broadcastCallback);

      // Get the 'message' handler that was registered
      const messageHandler = mockSubscriber.on.mock.calls.find((c) => c[0] === 'message')![1];

      const event = { type: 'token', address: 'abc123' };
      messageHandler(MONITOR_BROADCAST_CHANNEL, JSON.stringify(event));

      expect(broadcastCallback).toHaveBeenCalledWith(event);

      await service.onModuleDestroy();
    });

    it('skips malformed JSON without crashing', async () => {
      const { service } = createMocks();
      await service.onModuleInit();

      const broadcastCallback = jest.fn();
      service.onBroadcast(broadcastCallback);

      const messageHandler = mockSubscriber.on.mock.calls.find((c) => c[0] === 'message')![1];

      // Should not throw
      messageHandler(MONITOR_BROADCAST_CHANNEL, 'not-valid-json{{{');

      expect(broadcastCallback).not.toHaveBeenCalled();

      await service.onModuleDestroy();
    });
  });

  describe('publish', () => {
    it('publishes event to broadcast channel via valkey.publish', async () => {
      const { service, valkey } = createMocks();

      const event = { type: 'status_change', address: 'abc' };
      await service.publish(event);

      expect(valkey.publish).toHaveBeenCalledWith(MONITOR_BROADCAST_CHANNEL, event);
    });
  });

  describe('disabled monitor', () => {
    it('skips initialization when monitor is disabled', async () => {
      const { CONFIG } = jest.requireMock('../../src/config') as { CONFIG: { monitor: { enabled: boolean } } };
      const prev = CONFIG.monitor.enabled;
      CONFIG.monitor.enabled = false;

      try {
        const { service, valkey } = createMocks();
        await service.onModuleInit();

        expect(valkey.createClient).not.toHaveBeenCalled();
      } finally {
        CONFIG.monitor.enabled = prev;
      }
    });
  });

  describe('onModuleDestroy', () => {
    it('cleans up subscriber', async () => {
      const { service } = createMocks();
      await service.onModuleInit();

      await service.onModuleDestroy();

      expect(mockSubscriber.unsubscribe).toHaveBeenCalledWith(MONITOR_BROADCAST_CHANNEL);
      expect(mockSubscriber.disconnect).toHaveBeenCalled();
    });
  });
});
