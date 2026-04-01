import { TokenRepository } from '../../src/token/token.repository';
import { ExtractionStatus } from '../../src/types/token';
import { mockToken, mockTwitterProfile } from '../mocks/factories';

/**
 * Creates a TokenRepository with a mocked DrizzleDB.
 * Mocks the relational query API and insert/update/delete builders.
 */
const createMockDb = () => {
  const returning = jest.fn();
  const onConflictDoUpdate = jest.fn().mockReturnValue({ returning });
  const insertValues = jest.fn().mockReturnValue({ onConflictDoUpdate, returning });
  const insert = jest.fn().mockReturnValue({ values: insertValues });

  const updateWhere = jest.fn().mockReturnValue({ returning });
  const updateSet = jest.fn().mockReturnValue({ where: updateWhere });
  const update = jest.fn().mockReturnValue({ set: updateSet });

  const findFirst = jest.fn();

  const db = {
    insert: insert as any,
    update: update as any,
    query: { tokens: { findFirst } } as any,
  };

  const repo = new TokenRepository(db as any);

  return { repo, db, findFirst, insert, insertValues, onConflictDoUpdate, returning, update, updateSet, updateWhere };
};

// ====================================================================
// saveToken()
// ====================================================================

describe('TokenRepository.saveToken()', () => {
  test('inserts with onConflictDoUpdate and returns the row', async () => {
    const m = createMockDb();
    const token = mockToken({ websites: [{ url: 'https://testtoken.com', label: 'Website' }] });
    const fakeRow = { address: token.address };
    m.returning.mockResolvedValue([fakeRow]);

    const result = await m.repo.saveToken(token);

    expect(result).toBe(fakeRow);
    expect(m.insertValues).toHaveBeenCalledWith(
      expect.objectContaining({
        address: token.address,
        symbol: token.symbol,
        name: token.name,
        twitterUrl: token.twitter ?? null,
      }),
    );
    expect(m.onConflictDoUpdate).toHaveBeenCalled();
  });

  test('maps empty image to null', async () => {
    const m = createMockDb();
    m.returning.mockResolvedValue([{}]);

    await m.repo.saveToken(mockToken({ image: '' }));

    const values = m.insertValues.mock.calls[0][0];
    expect(values.image).toBeNull();
  });

  test('maps empty websites array to null', async () => {
    const m = createMockDb();
    m.returning.mockResolvedValue([{}]);

    await m.repo.saveToken(mockToken({ websites: [] }));

    const values = m.insertValues.mock.calls[0][0];
    expect(values.websites).toBeNull();
  });

  test('maps undefined website to null', async () => {
    const m = createMockDb();
    m.returning.mockResolvedValue([{}]);

    await m.repo.saveToken(mockToken({ website: undefined }));

    const values = m.insertValues.mock.calls[0][0];
    expect(values.website).toBeNull();
  });

  test('maps undefined twitter to null', async () => {
    const m = createMockDb();
    m.returning.mockResolvedValue([{}]);

    await m.repo.saveToken(mockToken({ twitter: undefined }));

    const values = m.insertValues.mock.calls[0][0];
    expect(values.twitterUrl).toBeNull();
  });

  test('resets extractionStatus to null on upsert', async () => {
    const m = createMockDb();
    m.returning.mockResolvedValue([{}]);

    await m.repo.saveToken(mockToken());

    const updateSet = m.onConflictDoUpdate.mock.calls[0][0].set;
    expect(updateSet.extractionStatus).toBeNull();
  });
});

// ====================================================================
// saveMonitoredToken()
// ====================================================================

describe('TokenRepository.saveMonitoredToken()', () => {
  const monitorData = {
    address: 'mint1',
    symbol: 'MON',
    name: 'Monitor Token',
    image: 'https://img.test/mon.png',
    website: 'https://montoken.com',
    twitterUrl: 'https://x.com/montoken',
    twitterHandle: 'montoken',
  };

  test('creates new token when no existing record', async () => {
    const m = createMockDb();
    m.findFirst.mockResolvedValue(undefined);
    const fakeRow = { address: 'mint1' };
    m.returning.mockResolvedValue([fakeRow]);

    await m.repo.saveMonitoredToken(monitorData);

    expect(m.insertValues).toHaveBeenCalledWith(
      expect.objectContaining({
        address: 'mint1',
        symbol: 'MON',
        name: 'Monitor Token',
        isFromMonitor: true,
      }),
    );
  });

  test('updates existing token without overwriting non-null fields', async () => {
    const m = createMockDb();
    m.findFirst.mockResolvedValue({
      address: 'mint1',
      symbol: 'EXISTING',
      name: 'Existing Token',
      image: null,
      website: null,
      twitterUrl: 'https://x.com/existing',
      twitterHandle: null,
      isFromMonitor: false,
    });
    m.returning.mockResolvedValue([{}]);

    await m.repo.saveMonitoredToken(monitorData);

    const setArg = m.updateSet.mock.calls[0][0];
    // Should not overwrite existing non-null fields
    expect(setArg.symbol).toBe('EXISTING');
    expect(setArg.name).toBe('Existing Token');
    expect(setArg.twitterUrl).toBe('https://x.com/existing');
    // Should fill null fields from monitor data
    expect(setArg.image).toBe('https://img.test/mon.png');
    expect(setArg.website).toBe('https://montoken.com');
    expect(setArg.twitterHandle).toBe('montoken');
    expect(setArg.isFromMonitor).toBe(true);
  });

  test('keeps all existing fields when existing token is fully populated', async () => {
    const m = createMockDb();
    m.findFirst.mockResolvedValue({
      address: 'mint1',
      symbol: 'EXISTING',
      name: 'Existing Token',
      image: 'https://img.test/existing.png',
      website: 'https://existing.com',
      twitterUrl: 'https://x.com/existing',
      twitterHandle: 'existing',
      isFromMonitor: false,
    });
    m.returning.mockResolvedValue([{}]);

    await m.repo.saveMonitoredToken(monitorData);

    const setArg = m.updateSet.mock.calls[0][0];
    expect(setArg.symbol).toBe('EXISTING');
    expect(setArg.name).toBe('Existing Token');
    expect(setArg.image).toBe('https://img.test/existing.png');
    expect(setArg.website).toBe('https://existing.com');
    expect(setArg.twitterUrl).toBe('https://x.com/existing');
    expect(setArg.twitterHandle).toBe('existing');
  });

  test('falls back to monitor data when existing symbol/name are empty strings', async () => {
    const m = createMockDb();
    m.findFirst.mockResolvedValue({
      address: 'mint1',
      symbol: '',
      name: '',
      image: null,
      website: null,
      twitterUrl: null,
      twitterHandle: null,
      isFromMonitor: false,
    });
    m.returning.mockResolvedValue([{}]);

    await m.repo.saveMonitoredToken(monitorData);

    const setArg = m.updateSet.mock.calls[0][0];
    expect(setArg.symbol).toBe('MON');
    expect(setArg.name).toBe('Monitor Token');
  });

  test('maps to null when both existing and monitor data lack optional fields', async () => {
    const m = createMockDb();
    m.findFirst.mockResolvedValue({
      address: 'mint1',
      symbol: 'EX',
      name: 'Existing',
      image: null,
      website: null,
      twitterUrl: null,
      twitterHandle: null,
      isFromMonitor: false,
    });
    m.returning.mockResolvedValue([{}]);

    await m.repo.saveMonitoredToken({ address: 'mint1', symbol: 'NEW', name: 'New' });

    const setArg = m.updateSet.mock.calls[0][0];
    expect(setArg.image).toBeNull();
    expect(setArg.website).toBeNull();
    expect(setArg.twitterUrl).toBeNull();
    expect(setArg.twitterHandle).toBeNull();
  });

  test('maps undefined optional fields to null for new tokens', async () => {
    const m = createMockDb();
    m.findFirst.mockResolvedValue(undefined);
    m.returning.mockResolvedValue([{}]);

    await m.repo.saveMonitoredToken({ address: 'mint2', symbol: 'TKN', name: 'Token' });

    const values = m.insertValues.mock.calls[0][0];
    expect(values.image).toBeNull();
    expect(values.website).toBeNull();
    expect(values.twitterUrl).toBeNull();
    expect(values.twitterHandle).toBeNull();
  });
});

// ====================================================================
// findByAddress()
// ====================================================================

describe('TokenRepository.findByAddress()', () => {
  test('returns row when found', async () => {
    const m = createMockDb();
    const fakeRow = { address: 'abc123' };
    m.findFirst.mockResolvedValue(fakeRow);

    const result = await m.repo.findByAddress('abc123');

    expect(result).toBe(fakeRow);
  });

  test('returns null when not found', async () => {
    const m = createMockDb();
    m.findFirst.mockResolvedValue(undefined);

    const result = await m.repo.findByAddress('missing');

    expect(result).toBeNull();
  });
});

// ====================================================================
// updateTwitterProfile()
// ====================================================================

describe('TokenRepository.updateTwitterProfile()', () => {
  test('calls update with address and mapped profile fields', async () => {
    const m = createMockDb();
    const profile = mockTwitterProfile();

    await m.repo.updateTwitterProfile('addr123', profile);

    const setArg = m.updateSet.mock.calls[0][0];
    expect(setArg.twitterHandle).toBe(profile.handle);
    expect(setArg.twitterBio).toBe(profile.bio ?? null);
    expect(setArg.twitterFollowers).toBe(profile.followers ?? null);
  });

  test('maps undefined bio and followers to null', async () => {
    const m = createMockDb();
    const profile = mockTwitterProfile({ bio: undefined, followers: undefined });

    await m.repo.updateTwitterProfile('addr123', profile);

    const setArg = m.updateSet.mock.calls[0][0];
    expect(setArg.twitterBio).toBeNull();
    expect(setArg.twitterFollowers).toBeNull();
  });
});

// ====================================================================
// updateExtractionStatus()
// ====================================================================

describe('TokenRepository.updateExtractionStatus()', () => {
  test('calls update with extraction status and address', async () => {
    const m = createMockDb();

    await m.repo.updateExtractionStatus('addr123', ExtractionStatus.NoClaims);

    const setArg = m.updateSet.mock.calls[0][0];
    expect(setArg.extractionStatus).toBe('no_claims');
    expect(setArg.updatedAt).toBeInstanceOf(Date);
  });
});
