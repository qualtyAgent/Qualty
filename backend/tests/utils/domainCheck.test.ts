import { isCustomWebsite, runDomainCheck } from '../../src/utils/domain';

describe('runDomainCheck', () => {
  test('custom domain passes', () => {
    const result = runDomainCheck('https://exampletoken.com');

    expect(result).toEqual({ passed: true, domainType: 'custom' });
  });

  test('developer platform passes', () => {
    const result = runDomainCheck('https://myapp.vercel.app');

    expect(result).toEqual({ passed: true, domainType: 'developer' });
  });

  test('social domain fails', () => {
    const result = runDomainCheck('https://x.com/tokenproject');

    expect(result).toEqual({
      passed: false,
      reason: 'Social link (x.com)',
      domainType: 'social',
    });
  });

  test('aggregator domain fails', () => {
    const result = runDomainCheck('https://linktr.ee/tokenproject');

    expect(result).toEqual({
      passed: false,
      reason: 'Link aggregator (linktr.ee)',
      domainType: 'aggregator',
    });
  });

  test('free builder domain fails', () => {
    const result = runDomainCheck('https://tokenproject.wixsite.com/main');

    expect(result).toEqual({
      passed: false,
      reason: 'Free web builder (.wixsite.com)',
      domainType: 'free-builder',
    });
  });

  test('invalid URL returns unknown', () => {
    const result = runDomainCheck('not a valid url at all!!!');

    expect(result).toEqual({
      passed: false,
      reason: 'Invalid URL',
      domainType: 'unknown',
    });
  });

  test('handles URL without http prefix', () => {
    const result = runDomainCheck('exampletoken.com');

    // Should prepend https:// internally and classify as custom
    expect(result).toEqual({ passed: true, domainType: 'custom' });
  });

  test('strips www. prefix before classifying', () => {
    const result = runDomainCheck('https://www.x.com/tokenproject');

    // www.x.com should match x.com in the social blocklist
    expect(result).toEqual({
      passed: false,
      reason: 'Social link (x.com)',
      domainType: 'social',
    });
  });
});

describe('isCustomWebsite', () => {
  test('returns false for unparseable URL', () => {
    expect(isCustomWebsite('://totally[broken')).toBe(false);
  });
});
