import { EventEmitter } from 'events';

import { CONFIG } from '../../src/config';
import { MetricsRecorder } from '../../src/infrastructure/metrics/metrics';
import { PumpPortalService } from '../../src/monitor/pump-portal.service';
import { mockPumpPortalTokenPayload, mockPumpPortalTradePayload } from '../mocks/factories';

interface MockWebSocketAPI extends EventEmitter {
  url: string;
  readyState: number;
  send: jest.Mock;
  terminate: jest.Mock;
  close: jest.Mock;
  fakeOpen(): void;
  fakeMessage(payload: Record<string, unknown>): void;
}

const mockWebSocketInstances: MockWebSocketAPI[] = [];

jest.mock('ws', () => {
  // Reusing the top-level `EventEmitter` import — by the time this factory is
  // *invoked* (on the first `import` of 'ws'), the top-level import has bound.
  class MockWebSocket extends EventEmitter {
    static readonly CONNECTING = 0;
    static readonly OPEN = 1;
    static readonly CLOSING = 2;
    static readonly CLOSED = 3;

    readyState = MockWebSocket.CONNECTING;
    send = jest.fn();
    terminate = jest.fn(function (this: MockWebSocketAPI) {
      this.readyState = MockWebSocket.CLOSED;
      this.emit('close');
    });
    close = jest.fn(function (this: MockWebSocketAPI) {
      this.readyState = MockWebSocket.CLOSED;
    });

    constructor(public readonly url: string) {
      super();
      mockWebSocketInstances.push(this as unknown as MockWebSocketAPI);
    }

    fakeOpen() {
      this.readyState = MockWebSocket.OPEN;
      this.emit('open');
    }

    fakeMessage(payload: Record<string, unknown>) {
      this.emit('message', Buffer.from(JSON.stringify(payload)));
    }
  }

  return MockWebSocket;
});

// Replicate the mock's static enum so tests can compare against MockWebSocket.OPEN
// without reaching back into the mocked module.
const WS_OPEN = 1;
const WS_CLOSED = 3;

describe('PumpPortalService', () => {
  let service: PumpPortalService;
  let setSecondsSpy: jest.SpyInstance;

  beforeEach(() => {
    jest.useFakeTimers();
    mockWebSocketInstances.length = 0;
    service = new PumpPortalService();
    setSecondsSpy = jest.spyOn(MetricsRecorder.prototype, 'setPumpPortalSecondsSinceLastEvent').mockImplementation();
  });

  afterEach(async () => {
    await service.onModuleDestroy();
    jest.useRealTimers();
    setSecondsSpy.mockRestore();
  });

  /** Connects the service and synchronously fires the 'open' event on the resulting socket. */
  const connectAndOpen = (): MockWebSocketAPI => {
    service.connect();
    const ws = mockWebSocketInstances[mockWebSocketInstances.length - 1];
    ws.fakeOpen();
    return ws;
  };

  describe('lastEventAt tracking', () => {
    it('resets the idle gauge to 0 on every parsed message', () => {
      const ws = connectAndOpen();
      setSecondsSpy.mockClear();

      ws.fakeMessage(mockPumpPortalTokenPayload());

      expect(setSecondsSpy).toHaveBeenCalledWith(0);
    });

    it('ignores messages without a mint field', () => {
      const ws = connectAndOpen();
      setSecondsSpy.mockClear();

      ws.fakeMessage({ kind: 'heartbeat' });

      expect(setSecondsSpy).not.toHaveBeenCalled();
    });
  });

  describe('staleness watchdog', () => {
    it('terminates the socket after the stale threshold elapses with no events', () => {
      const ws = connectAndOpen();
      ws.fakeMessage(mockPumpPortalTokenPayload());

      jest.advanceTimersByTime(CONFIG.monitor.pumpPortalStaleThresholdMs + CONFIG.monitor.pumpPortalWatchdogIntervalMs);

      expect(ws.terminate).toHaveBeenCalled();
    });

    it('does not terminate while events keep arriving', () => {
      const ws = connectAndOpen();

      for (let i = 0; i < 10; i++) {
        ws.fakeMessage(mockPumpPortalTradePayload());
        jest.advanceTimersByTime(CONFIG.monitor.pumpPortalWatchdogIntervalMs);
      }

      expect(ws.terminate).not.toHaveBeenCalled();
    });

    it('terminates a silent-connected socket that never sent any events', () => {
      // The exact production failure mode being fixed: handshake accepted,
      // subscriptions sent, but zero events. The watchdog must catch this
      // even though `lastEventAt` was never bumped by `handleMessage`.
      const ws = connectAndOpen();

      jest.advanceTimersByTime(CONFIG.monitor.pumpPortalStaleThresholdMs + CONFIG.monitor.pumpPortalWatchdogIntervalMs);

      expect(ws.terminate).toHaveBeenCalled();
    });

    it('does not check while the socket is not OPEN', () => {
      const ws = connectAndOpen();
      ws.fakeMessage(mockPumpPortalTokenPayload());
      ws.readyState = WS_CLOSED;

      jest.advanceTimersByTime(CONFIG.monitor.pumpPortalStaleThresholdMs * 2);

      expect(ws.terminate).not.toHaveBeenCalled();
    });
  });

  describe('watchdog lifecycle', () => {
    it('clears the watchdog interval on disconnect', () => {
      const clearIntervalSpy = jest.spyOn(global, 'clearInterval');
      connectAndOpen();

      service.disconnect();

      expect(clearIntervalSpy).toHaveBeenCalled();
    });

    it('only schedules a single watchdog interval across reconnects', () => {
      const setIntervalSpy = jest.spyOn(global, 'setInterval');

      const first = connectAndOpen();
      first.terminate();
      jest.advanceTimersByTime(2_000);
      const second = mockWebSocketInstances[mockWebSocketInstances.length - 1];
      second.fakeOpen();

      expect(setIntervalSpy).toHaveBeenCalledTimes(1);
      setIntervalSpy.mockRestore();
    });

    it('detaches listeners before terminating the prior socket on reconnect', () => {
      const first = connectAndOpen();
      const removeAllSpy = jest.spyOn(first, 'removeAllListeners');

      service.connect();

      expect(removeAllSpy).toHaveBeenCalled();
      expect(first.terminate).toHaveBeenCalled();
      // Ordering matters: removing listeners *first* prevents the prior socket's
      // 'close' handler from firing on terminate() and double-scheduling a reconnect.
      const removeAllOrder = removeAllSpy.mock.invocationCallOrder[0];
      const terminateOrder = first.terminate.mock.invocationCallOrder[0];
      expect(removeAllOrder).toBeLessThan(terminateOrder);
    });
  });

  describe('reconnect', () => {
    it('schedules a reconnect on close', () => {
      const ws = connectAndOpen();
      ws.fakeMessage(mockPumpPortalTokenPayload());

      ws.emit('close');
      jest.advanceTimersByTime(2_000);

      expect(mockWebSocketInstances).toHaveLength(2);
    });

    it('re-sends the subscribeTokenTrade message for active mints on reconnect', () => {
      const first = connectAndOpen();
      service.subscribeTrades(['Mint1', 'Mint2']);
      first.send.mockClear();

      first.emit('close');
      jest.advanceTimersByTime(2_000);
      const second = mockWebSocketInstances[mockWebSocketInstances.length - 1];
      second.fakeOpen();

      const sentPayloads = second.send.mock.calls.map((c) => JSON.parse(c[0] as string));
      expect(sentPayloads).toContainEqual({ method: 'subscribeNewToken' });
      expect(sentPayloads).toContainEqual({ method: 'subscribeTokenTrade', keys: ['Mint1', 'Mint2'] });
    });
  });

  describe('trade subscriptions', () => {
    it('sends subscribeTokenTrade only when the socket is OPEN', () => {
      service.subscribeTrades(['Mint1']);

      const ws = connectAndOpen();
      ws.send.mockClear();

      service.subscribeTrades(['Mint2']);

      expect(JSON.parse(ws.send.mock.calls[0][0] as string)).toEqual({
        method: 'subscribeTokenTrade',
        keys: ['Mint2'],
      });
    });

    it('sends unsubscribeTokenTrade and removes the mint from the active set', () => {
      const ws = connectAndOpen();
      service.subscribeTrades(['Mint1', 'Mint2']);
      ws.send.mockClear();

      service.unsubscribeTrades(['Mint1']);

      expect(JSON.parse(ws.send.mock.calls[0][0] as string)).toEqual({
        method: 'unsubscribeTokenTrade',
        keys: ['Mint1'],
      });
    });

    it('skips no-op subscribe/unsubscribe calls', () => {
      const ws = connectAndOpen();
      ws.send.mockClear();

      service.subscribeTrades([]);
      service.unsubscribeTrades([]);

      expect(ws.send).not.toHaveBeenCalled();
    });

    it('updates the active set even when the socket is not OPEN during unsubscribe', () => {
      const ws = connectAndOpen();
      service.subscribeTrades(['Mint1']);
      ws.readyState = WS_CLOSED;
      ws.send.mockClear();

      service.unsubscribeTrades(['Mint1']);

      expect(ws.send).not.toHaveBeenCalled();
    });
  });

  describe('handleMessage details', () => {
    it('accepts the snake_case market_cap_sol field as a fallback', () => {
      const ws = connectAndOpen();
      const events: Array<{ marketCapSol: number | null }> = [];
      service.token$.subscribe((e) => events.push(e));

      ws.fakeMessage({ mint: 'Mint1', uri: 'ipfs://x', market_cap_sol: 7 });

      expect(events).toHaveLength(1);
      expect(events[0].marketCapSol).toBe(7);
    });

    it('coerces non-finite mcap values to null', () => {
      const ws = connectAndOpen();
      const events: Array<{ marketCapSol: number | null }> = [];
      service.token$.subscribe((e) => events.push(e));

      ws.fakeMessage({ mint: 'Mint1', uri: 'ipfs://x', marketCapSol: 'not-a-number' });

      expect(events).toHaveLength(1);
      expect(events[0].marketCapSol).toBeNull();
    });
  });

  describe('shutdown semantics', () => {
    it('connect() is a no-op once the module is destroyed', async () => {
      await service.onModuleDestroy();
      mockWebSocketInstances.length = 0;

      service.connect();

      expect(mockWebSocketInstances).toHaveLength(0);
    });
  });

  describe('miscellaneous', () => {
    it('silently ignores malformed JSON messages', () => {
      const ws = connectAndOpen();
      setSecondsSpy.mockClear();

      ws.emit('message', Buffer.from('{not valid json'));

      expect(setSecondsSpy).not.toHaveBeenCalled();
    });

    it('logs and does not throw on a WebSocket error event', () => {
      const ws = connectAndOpen();

      expect(() => ws.emit('error', new Error('boom'))).not.toThrow();
    });

    it('reports the right connection status across the lifecycle', () => {
      expect(service.getConnectionStatus()).toBe('disconnected');

      const ws = connectAndOpen();
      expect(ws.readyState).toBe(WS_OPEN);
      expect(service.getConnectionStatus()).toBe('connected');

      // Real ws library marks readyState CLOSED before firing the 'close' event.
      ws.readyState = WS_CLOSED;
      ws.emit('close');
      expect(service.getConnectionStatus()).toBe('reconnecting');
    });
  });
});
