import { MonitoredTokenDto, MonitorTokensPaginatedDto } from '../../src/monitor/monitor.dto';
import { MonitoredTokenEntity } from '../../src/monitor/monitored-token.entity';
import { TokenEntity } from '../../src/token/token.entity';
import { MonitoredTokenStatus } from '../../src/types/monitor-status';

const mockMonitoredTokenEntity = (overrides: Partial<TokenEntity> = {}): MonitoredTokenEntity => {
  const token = Object.assign(new TokenEntity(), {
    address: 'mint1',
    symbol: 'TKN',
    name: 'TestToken',
    image: 'https://img.test/logo.png',
    twitterUrl: 'https://x.com/testtoken',
    twitterHandle: 'testtoken',
    website: 'https://testtoken.com',
    ...overrides,
  });

  return Object.assign(new MonitoredTokenEntity(), {
    address: 'mint1',
    status: MonitoredTokenStatus.Monitoring,
    token,
    detectedAt: new Date('2026-03-20T12:00:00Z'),
  });
};

describe('MonitorTokenDto', () => {
  it('maps entity to DTO with all fields', () => {
    const entity = mockMonitoredTokenEntity();

    const dto = MonitoredTokenDto.fromEntity(entity);

    expect(dto.address).toBe('mint1');
    expect(dto.symbol).toBe('TKN');
    expect(dto.name).toBe('TestToken');
    expect(dto.image).toBe('https://img.test/logo.png');
    expect(dto.twitterUrl).toBe('https://x.com/testtoken');
    expect(dto.twitterHandle).toBe('testtoken');
    expect(dto.websiteUrl).toBe('https://testtoken.com');
    expect(dto.status).toBe(MonitoredTokenStatus.Monitoring);
    expect(dto.detectedAt).toBe('2026-03-20T12:00:00.000Z');
  });

  it('maps null/undefined optional fields to null', () => {
    const entity = mockMonitoredTokenEntity({
      image: undefined,
      twitterUrl: undefined,
      twitterHandle: undefined,
      website: undefined,
    });

    const dto = MonitoredTokenDto.fromEntity(entity);

    expect(dto.image).toBeNull();
    expect(dto.twitterUrl).toBeNull();
    expect(dto.twitterHandle).toBeNull();
    expect(dto.websiteUrl).toBeNull();
  });

  it('does not include marketCap fields by default', () => {
    const dto = MonitoredTokenDto.fromEntity(mockMonitoredTokenEntity());

    expect(dto.marketCapSol).toBeUndefined();
    expect(dto.marketCapUsd).toBeUndefined();
  });
});

describe('PaginatedMonitorTokensDto', () => {
  it('wraps items with pagination metadata', () => {
    const items = [MonitoredTokenDto.fromEntity(mockMonitoredTokenEntity())];

    const dto = new MonitorTokensPaginatedDto(items, 42, 2, 20);

    expect(dto.items).toHaveLength(1);
    expect(dto.total).toBe(42);
    expect(dto.page).toBe(2);
    expect(dto.limit).toBe(20);
  });
});
