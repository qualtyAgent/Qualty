import { MonitorFilterService } from '../../src/monitor/monitor-filter.service';
import { IpfsTokenMetadata, PumpPortalEvent } from '../../src/types/monitor';

const buildEvent = (overrides: Partial<PumpPortalEvent> = {}): PumpPortalEvent => ({
  mint: 'TokenMint123',
  uri: 'ipfs://QmTest',
  name: 'TestToken',
  symbol: 'TST',
  marketCapSol: null,
  ...overrides,
});

const buildMetadata = (overrides: Partial<IpfsTokenMetadata> = {}): IpfsTokenMetadata => ({
  name: 'TestToken',
  symbol: 'TST',
  twitter: 'https://x.com/testtoken',
  website: 'https://testtoken.com',
  image: 'ipfs://QmImage',
  ...overrides,
});

describe('MonitorFilterService', () => {
  const filter = new MonitorFilterService();

  it('passes a token with twitter handle + custom website', () => {
    const result = filter.tryBuild(buildEvent(), buildMetadata());
    expect(result).not.toBeNull();
    expect(result!.twitterHandle).toBe('testtoken');
    expect(result!.twitterUrl).toBe('https://x.com/testtoken');
    expect(result!.websiteUrl).toBe('https://testtoken.com');
  });

  it('rejects tokens without twitter', () => {
    const result = filter.tryBuild(buildEvent(), buildMetadata({ twitter: '' }));
    expect(result).toBeNull();
  });

  it('rejects tokens with only whitespace twitter', () => {
    const result = filter.tryBuild(buildEvent(), buildMetadata({ twitter: '   ' }));
    expect(result).toBeNull();
  });

  it('rejects tokens without a website', () => {
    const result = filter.tryBuild(buildEvent(), buildMetadata({ website: '' }));
    expect(result).toBeNull();
  });

  it('rejects tokens with a social domain website', () => {
    const result = filter.tryBuild(buildEvent(), buildMetadata({ website: 'https://twitter.com/user' }));
    expect(result).toBeNull();
  });

  it('rejects tokens with a free builder website', () => {
    const result = filter.tryBuild(buildEvent(), buildMetadata({ website: 'https://mysite.wixsite.com' }));
    expect(result).toBeNull();
  });

  it('rejects tokens with a crypto tool website', () => {
    const result = filter.tryBuild(buildEvent(), buildMetadata({ website: 'https://pump.fun' }));
    expect(result).toBeNull();
  });

  it('accepts tokens with a developer platform website', () => {
    const result = filter.tryBuild(buildEvent(), buildMetadata({ website: 'https://myapp.vercel.app' }));
    expect(result).not.toBeNull();
    expect(result!.websiteUrl).toBe('https://myapp.vercel.app');
  });

  it('accepts X community URLs — sets twitterUrl but null twitterHandle', () => {
    const result = filter.tryBuild(buildEvent(), buildMetadata({ twitter: 'https://x.com/i/communities/123456' }));
    expect(result).not.toBeNull();
    expect(result!.twitterHandle).toBeNull();
    expect(result!.twitterUrl).toBe('https://x.com/i/communities/123456');
  });

  it('uses PumpPortal name/symbol as primary, falls back to IPFS metadata', () => {
    const result = filter.tryBuild(
      buildEvent({ name: 'PPName', symbol: 'PPS' }),
      buildMetadata({ name: 'IPFSName', symbol: 'IPS' }),
    );
    expect(result!.name).toBe('PPName');
    expect(result!.symbol).toBe('PPS');
  });

  it('falls back to IPFS metadata when PumpPortal fields are empty', () => {
    const result = filter.tryBuild(
      buildEvent({ name: '', symbol: '' }),
      buildMetadata({ name: 'IPFSName', symbol: 'IPS' }),
    );
    expect(result!.name).toBe('IPFSName');
    expect(result!.symbol).toBe('IPS');
  });

  it('prepends https:// to website URLs without protocol', () => {
    const result = filter.tryBuild(buildEvent(), buildMetadata({ website: 'testtoken.com' }));
    expect(result).not.toBeNull();
    expect(result!.websiteUrl).toBe('https://testtoken.com');
  });

  it('rewrites IPFS image URLs to use the primary gateway', () => {
    const result = filter.tryBuild(buildEvent(), buildMetadata({ image: 'ipfs://QmAbc123' }));
    expect(result).not.toBeNull();
    expect(result!.image).toContain('pump.mypinata.cloud');
  });

  it('sets image to null when metadata has no image', () => {
    const result = filter.tryBuild(buildEvent(), buildMetadata({ image: null }));
    expect(result).not.toBeNull();
    expect(result!.image).toBeNull();
  });

  it('extracts handle from bare twitter handle string', () => {
    const result = filter.tryBuild(buildEvent(), buildMetadata({ twitter: 'myhandle' }));
    expect(result).not.toBeNull();
    expect(result!.twitterHandle).toBe('myhandle');
    expect(result!.twitterUrl).toBe('https://x.com/myhandle');
  });

  it('rejects websites with extra path segments', () => {
    const result = filter.tryBuild(buildEvent(), buildMetadata({ website: 'https://example.com/some/page' }));
    expect(result).toBeNull();
  });

  it('passes through unrecognized HTTP twitter URL as twitterUrl', () => {
    const result = filter.tryBuild(buildEvent(), buildMetadata({ twitter: 'https://some-random-site.com/profile' }));
    expect(result).not.toBeNull();
    expect(result!.twitterHandle).toBeNull();
    expect(result!.twitterUrl).toBe('https://some-random-site.com/profile');
  });

  it('sets twitterUrl to null for unrecognized non-HTTP twitter string', () => {
    const result = filter.tryBuild(buildEvent(), buildMetadata({ twitter: '!!!invalid!!!' }));
    expect(result).not.toBeNull();
    expect(result!.twitterHandle).toBeNull();
    expect(result!.twitterUrl).toBeNull();
  });

  it('prepends https:// to community URL without protocol', () => {
    const result = filter.tryBuild(buildEvent(), buildMetadata({ twitter: 'x.com/i/communities/123456' }));
    expect(result).not.toBeNull();
    expect(result!.twitterUrl).toBe('https://x.com/i/communities/123456');
  });

  it('falls back to "Unknown" name and "???" symbol when both sources are empty', () => {
    const result = filter.tryBuild(buildEvent({ name: '', symbol: '' }), buildMetadata({ name: '', symbol: '' }));
    expect(result).not.toBeNull();
    expect(result!.name).toBe('Unknown');
    expect(result!.symbol).toBe('???');
  });
});
