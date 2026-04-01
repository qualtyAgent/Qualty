import { extractIpfsPath, IPFS_GATEWAYS, rewriteIpfsUrl, sanitizeImageUrl } from '../../src/utils/ipfs';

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

  test('recognizes bare CIDv0 (Qm prefix)', () => {
    expect(extractIpfsPath('QmTTycBHDu3dKe3uCf1MB7Q8qFoKc5VmRrbFZebsESp1JD')).toBe(
      'QmTTycBHDu3dKe3uCf1MB7Q8qFoKc5VmRrbFZebsESp1JD',
    );
  });

  test('recognizes bare CIDv1 with bafybei prefix', () => {
    expect(extractIpfsPath('bafybeifpkxeuk5ny43vahtkhdarkc3nx6wmy6efwaewhnqrhbpphtqflwi')).toBe(
      'bafybeifpkxeuk5ny43vahtkhdarkc3nx6wmy6efwaewhnqrhbpphtqflwi',
    );
  });

  test('recognizes bare CIDv1 with bafkrei prefix', () => {
    expect(extractIpfsPath('bafkreidlpgvdlu26abxeen5hxety4hbbucdyx3szgsrn7uztlvemvrdb5e')).toBe(
      'bafkreidlpgvdlu26abxeen5hxety4hbbucdyx3szgsrn7uztlvemvrdb5e',
    );
  });

  test('returns null for non-IPFS URL', () => {
    expect(extractIpfsPath('https://cdn.dexscreener.com/img.png')).toBeNull();
  });

  test('returns null for bare filename', () => {
    expect(extractIpfsPath('5WTCZGQLdjJfgzuVLgccJvzCeSCTyAvamJ5JBT6PSuAp.webp')).toBeNull();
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

  test('rewrites bare CID to Pinata gateway', () => {
    expect(rewriteIpfsUrl('bafybeifpkxeuk5ny43vahtkhdarkc3nx6wmy6efwaewhnqrhbpphtqflwi')).toBe(
      'https://pump.mypinata.cloud/ipfs/bafybeifpkxeuk5ny43vahtkhdarkc3nx6wmy6efwaewhnqrhbpphtqflwi',
    );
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
// sanitizeImageUrl()
// ====================================================================

describe('sanitizeImageUrl()', () => {
  test('rewrites bare CID to valid Pinata URL', () => {
    expect(sanitizeImageUrl('bafkreidlpgvdlu26abxeen5hxety4hbbucdyx3szgsrn7uztlvemvrdb5e')).toBe(
      'https://pump.mypinata.cloud/ipfs/bafkreidlpgvdlu26abxeen5hxety4hbbucdyx3szgsrn7uztlvemvrdb5e',
    );
  });

  test('passes through valid HTTPS URL', () => {
    const url = 'https://cdn.dexscreener.com/img.png';
    expect(sanitizeImageUrl(url)).toBe(url);
  });

  test('passes through valid HTTP URL', () => {
    const url = 'http://example.com/img.png';
    expect(sanitizeImageUrl(url)).toBe(url);
  });

  test('returns null for bare filename', () => {
    expect(sanitizeImageUrl('5WTCZGQLdjJfgzuVLgccJvzCeSCTyAvamJ5JBT6PSuAp.webp')).toBeNull();
  });

  test('returns null for random string', () => {
    expect(sanitizeImageUrl('not-a-url-or-cid')).toBeNull();
  });

  test('rewrites ipfs:// URL to valid Pinata URL', () => {
    expect(sanitizeImageUrl('ipfs://QmAbc123')).toBe('https://pump.mypinata.cloud/ipfs/QmAbc123');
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
