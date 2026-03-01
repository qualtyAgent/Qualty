import { extractIpfsPath, IPFS_GATEWAYS, rewriteIpfsUrl } from '../../src/utils/ipfs';

// ====================================================================
// extractIpfsPath()
// ====================================================================

describe('extractIpfsPath()', () => {
  test('extracts path from ipfs:// protocol URL', () => {
    expect(extractIpfsPath('ipfs://QmAbc123')).toBe('QmAbc123');
  });

  test('strips redundant ipfs/ prefix from ipfs:// URL', () => {
    // Some IPFS URLs double-prefix: ipfs://ipfs/Qm...
    expect(extractIpfsPath('ipfs://ipfs/QmAbc123')).toBe('QmAbc123');
  });

  test('extracts path from gateway URL', () => {
    expect(extractIpfsPath('https://cf-ipfs.com/ipfs/QmAbc123')).toBe('QmAbc123');
  });

  test('preserves query string from gateway URL', () => {
    expect(extractIpfsPath('https://cf-ipfs.com/ipfs/QmAbc?w=200')).toBe('QmAbc?w=200');
  });

  test('returns null for non-IPFS URL', () => {
    expect(extractIpfsPath('https://cdn.dexscreener.com/img.png')).toBeNull();
  });

  test('returns null for invalid URL', () => {
    expect(extractIpfsPath('not-a-url')).toBeNull();
  });

  test('is case-insensitive for ipfs:// scheme', () => {
    expect(extractIpfsPath('IPFS://QmAbc')).toBe('QmAbc');
  });
});

// ====================================================================
// rewriteIpfsUrl()
// ====================================================================

describe('rewriteIpfsUrl()', () => {
  test('rewrites ipfs:// URL to Pinata gateway', () => {
    expect(rewriteIpfsUrl('ipfs://QmAbc123')).toBe('https://pump.mypinata.cloud/ipfs/QmAbc123');
  });

  test('rewrites gateway URL to Pinata gateway', () => {
    expect(rewriteIpfsUrl('https://cf-ipfs.com/ipfs/QmAbc123')).toBe('https://pump.mypinata.cloud/ipfs/QmAbc123');
  });

  test('returns non-IPFS URL unchanged', () => {
    const url = 'https://cdn.example.com/img.png';
    expect(rewriteIpfsUrl(url)).toBe(url);
  });
});

// ====================================================================
// IPFS_GATEWAYS
// ====================================================================

describe('IPFS_GATEWAYS', () => {
  test('exports 3 gateways with Pinata first', () => {
    expect(IPFS_GATEWAYS).toHaveLength(3);
    expect(IPFS_GATEWAYS[0]).toContain('mypinata.cloud');
  });
});
