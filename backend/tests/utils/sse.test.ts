import { HttpException, HttpStatus } from '@nestjs/common';
import { EventEmitter } from 'events';

import { setupSse, withSse } from '../../src/utils/sse';

/** Mock Express Response shape with enough methods for SSE tests. */
interface MockResponse {
  writeHead: jest.Mock;
  write: jest.Mock;
  end: jest.Mock;
  on: (event: string, cb: () => void) => MockResponse;
  _emitter: EventEmitter;
}

const createMockResponse = (): MockResponse => {
  const emitter = new EventEmitter();
  const res: MockResponse = {
    writeHead: jest.fn(),
    write: jest.fn(),
    end: jest.fn(),
    on: (event: string, cb: () => void) => {
      emitter.on(event, cb);
      return res;
    },
    _emitter: emitter,
  };
  return res;
};

// ====================================================================
// setupSse()
// ====================================================================

describe('setupSse()', () => {
  test('sets SSE headers on the response', () => {
    const res = createMockResponse();
    setupSse(res as any);

    expect(res.writeHead).toHaveBeenCalledWith(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
    });
  });

  test('sendLog writes SSE-formatted log event', () => {
    const res = createMockResponse();
    const { sendLog } = setupSse(res as any);

    sendLog('Processing token...');

    expect(res.write).toHaveBeenCalledWith('data: {"type":"log","message":"Processing token..."}\n\n');
  });

  test('sendResult writes SSE-formatted result event and ends response', () => {
    const res = createMockResponse();
    const { sendResult } = setupSse<{ value: number }>(res as any);

    sendResult({ value: 42 });

    expect(res.write).toHaveBeenCalledWith('data: {"type":"result","data":{"value":42}}\n\n');
    expect(res.end).toHaveBeenCalled();
  });

  test('sendLog is a no-op after connection closes', () => {
    const res = createMockResponse();
    const { sendLog } = setupSse(res as any);

    // Simulate client disconnect
    res._emitter.emit('close');

    sendLog('should be ignored');
    // writeHead was called during setup, but no write after close
    expect(res.write).not.toHaveBeenCalled();
  });

  test('sendResult is a no-op after connection closes', () => {
    const res = createMockResponse();
    const { sendResult } = setupSse<string>(res as any);

    res._emitter.emit('close');

    sendResult('ignored');
    expect(res.write).not.toHaveBeenCalled();
    expect(res.end).not.toHaveBeenCalled();
  });
});

// ====================================================================
// withSse()
// ====================================================================

describe('withSse()', () => {
  // Suppress console.warn/error during error-handling tests
  beforeEach(() => {
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    jest.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  test('calls handler with stream and runs successfully', async () => {
    const res = createMockResponse();
    const handler = jest.fn(async (stream: any) => {
      stream.sendLog('hello');
      stream.sendResult({ ok: true });
    });

    await withSse(res as any, handler);

    expect(handler).toHaveBeenCalled();
    // Verify SSE data was actually written (log + result)
    expect(res.write).toHaveBeenCalledTimes(2);
  });

  test('sends error result for HttpException', async () => {
    const res = createMockResponse();

    await withSse(res as any, async () => {
      throw new HttpException('Token not found', HttpStatus.NOT_FOUND);
    });

    // Should write a log event and a result event with the error message
    const writes = res.write.mock.calls.map((c: any[]) => c[0]);
    const resultWrite = writes.find((w: string) => w.includes('"type":"result"'));
    expect(resultWrite).toContain('Token not found');
  });

  test('sends error result for unexpected Error', async () => {
    const res = createMockResponse();

    await withSse(res as any, async () => {
      throw new Error('unexpected crash');
    });

    const writes = res.write.mock.calls.map((c: any[]) => c[0]);
    const resultWrite = writes.find((w: string) => w.includes('"type":"result"'));
    expect(resultWrite).toContain('unexpected crash');
  });

  test('sends error result for non-Error throws', async () => {
    const res = createMockResponse();

    await withSse(res as any, async () => {
      throw 'string error'; // eslint-disable-line no-throw-literal
    });

    const writes = res.write.mock.calls.map((c: any[]) => c[0]);
    const resultWrite = writes.find((w: string) => w.includes('"type":"result"'));
    expect(resultWrite).toContain('string error');
  });
});
