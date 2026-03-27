import { MonitoredTokenDto, MonitorTokensPaginatedDto, MonitorTokensQueryDto } from '../../src/monitor-api/monitor.dto';
import type { MonitoredTokenWithToken } from '../../src/monitor-infrastructure/monitored-token.converters';
import type { TokenRow } from '../../src/token/token.converters';
import { MonitoredTokenStatus } from '../../src/types/monitor-status';

const mockMonitoredTokenRow = (tokenOverrides: Partial<TokenRow> = {}): MonitoredTokenWithToken => {
  const token = {
    address: 'mint1',
    symbol: 'TKN',
    name: 'TestToken',
    image: 'https://img.test/logo.png',
    twitterUrl: 'https://x.com/testtoken',
    twitterHandle: 'testtoken',
    website: 'https://testtoken.com',
    marketCap: 0,
    liquidity: 0,
    dexUrl: null,
    telegram: null,
    websites: null,
    twitterBio: null,
    twitterFollowers: null,
    isFromMonitor: false,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...tokenOverrides,
  } as TokenRow;

  return {
    address: 'mint1',
    status: MonitoredTokenStatus.Monitoring,
    token,
    detectedAt: new Date('2026-03-20T12:00:00Z'),
    updatedAt: new Date(),
  } as MonitoredTokenWithToken;
};

describe('MonitorTokenDto', () => {
  it('maps row to DTO with all fields', () => {
    const row = mockMonitoredTokenRow();

    const dto = MonitoredTokenDto.fromEntity(row);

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
    const row = mockMonitoredTokenRow({
      image: undefined as any,
      twitterUrl: undefined as any,
      twitterHandle: undefined as any,
      website: undefined as any,
    });

    const dto = MonitoredTokenDto.fromEntity(row);

    expect(dto.image).toBeNull();
    expect(dto.twitterUrl).toBeNull();
    expect(dto.twitterHandle).toBeNull();
    expect(dto.websiteUrl).toBeNull();
  });

  it('does not include marketCap fields by default', () => {
    const dto = MonitoredTokenDto.fromEntity(mockMonitoredTokenRow());

    expect(dto.marketCapSol).toBeUndefined();
    expect(dto.marketCapUsd).toBeUndefined();
  });
});

describe('MonitorTokensQueryDto', () => {
  it('has correct defaults', () => {
    const dto = new MonitorTokensQueryDto();

    expect(dto.page).toBe(0);
    expect(dto.limit).toBe(20);
    expect(dto.status).toBeUndefined();
  });

  it('accepts explicit values', () => {
    const dto = new MonitorTokensQueryDto();
    dto.page = 3;
    dto.limit = 50;
    dto.status = MonitoredTokenStatus.Monitoring;

    expect(dto.page).toBe(3);
    expect(dto.limit).toBe(50);
    expect(dto.status).toBe(MonitoredTokenStatus.Monitoring);
  });
});

describe('PaginatedMonitorTokensDto', () => {
  it('wraps items with pagination metadata', () => {
    const items = [MonitoredTokenDto.fromEntity(mockMonitoredTokenRow())];

    const dto = new MonitorTokensPaginatedDto(items, 42, 2, 20);

    expect(dto.items).toHaveLength(1);
    expect(dto.total).toBe(42);
    expect(dto.page).toBe(2);
    expect(dto.limit).toBe(20);
  });
});
