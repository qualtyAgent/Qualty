import { ForbiddenException } from '@nestjs/common';

import { InternalGuard } from '../../src/infrastructure/guards/internal.guard';

const createMockContext = (headerValue?: string) => ({
  switchToHttp: () => ({
    getRequest: () => ({
      headers: headerValue !== undefined ? { 'x-internal-key': headerValue } : {},
    }),
  }),
});

describe('InternalGuard', () => {
  const guard = new InternalGuard();

  it('allows request when header matches secret', async () => {
    const { CONFIG } = await import('../../src/config');
    const original = CONFIG.monitor.internalSecret;
    CONFIG.monitor.internalSecret = 'test-secret';

    const context = createMockContext('test-secret');
    const result = guard.canActivate(context as any);

    expect(result).toBe(true);
    CONFIG.monitor.internalSecret = original;
  });

  it('throws ForbiddenException when header does not match', async () => {
    const { CONFIG } = await import('../../src/config');
    const original = CONFIG.monitor.internalSecret;
    CONFIG.monitor.internalSecret = 'correct-secret';

    const context = createMockContext('wrong-secret');

    expect(() => guard.canActivate(context as any)).toThrow(ForbiddenException);
    expect(() => guard.canActivate(context as any)).toThrow('Invalid internal key');
    CONFIG.monitor.internalSecret = original;
  });

  it('throws ForbiddenException when header is missing', async () => {
    const { CONFIG } = await import('../../src/config');
    const original = CONFIG.monitor.internalSecret;
    CONFIG.monitor.internalSecret = 'some-secret';

    const context = createMockContext();

    expect(() => guard.canActivate(context as any)).toThrow(ForbiddenException);
    expect(() => guard.canActivate(context as any)).toThrow('Invalid internal key');
    CONFIG.monitor.internalSecret = original;
  });

  it('throws ForbiddenException when secret is empty (fail-closed)', async () => {
    const { CONFIG } = await import('../../src/config');
    const original = CONFIG.monitor.internalSecret;
    CONFIG.monitor.internalSecret = '';

    const context = createMockContext('any-value');

    expect(() => guard.canActivate(context as any)).toThrow(ForbiddenException);
    expect(() => guard.canActivate(context as any)).toThrow('Internal endpoint not configured');
    CONFIG.monitor.internalSecret = original;
  });
});
