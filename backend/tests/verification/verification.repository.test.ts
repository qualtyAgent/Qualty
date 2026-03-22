import { VerificationRepository } from '../../src/verification/verification.repository';

/**
 * Creates a VerificationRepository with a mocked DrizzleDB.
 */
const createMockDb = () => {
  const returning = jest.fn().mockResolvedValue([]);
  const insertValues = jest.fn().mockReturnValue({ returning });
  const insert = jest.fn().mockReturnValue({ values: insertValues });

  const deleteWhere = jest.fn();
  const deleteFn = jest.fn().mockReturnValue({ where: deleteWhere });

  const updateWhere = jest.fn();
  const updateSet = jest.fn().mockReturnValue({ where: updateWhere });
  const update = jest.fn().mockReturnValue({ set: updateSet });

  const findFirst = jest.fn();

  const db = {
    insert: insert as any,
    delete: deleteFn as any,
    update: update as any,
    query: { verifications: { findFirst } } as any,
  };

  const repo = new VerificationRepository(db as any);

  return {
    repo,
    db,
    findFirst,
    insert,
    insertValues,
    returning,
    deleteFn,
    deleteWhere,
    update,
    updateSet,
    updateWhere,
  };
};

// ====================================================================
// findLatestByAddress()
// ====================================================================

describe('VerificationRepository.findLatestByAddress()', () => {
  test('returns row with nested relations when found', async () => {
    const m = createMockDb();
    const fakeRow = { id: 1, claimVerdicts: [] };
    m.findFirst.mockResolvedValue(fakeRow);

    const result = await m.repo.findLatestByAddress('addr123');

    expect(result).toBe(fakeRow);
    expect(m.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        with: { claimVerdicts: { with: { claim: true } } },
      }),
    );
  });

  test('returns null when not found', async () => {
    const m = createMockDb();
    m.findFirst.mockResolvedValue(undefined);

    const result = await m.repo.findLatestByAddress('missing');

    expect(result).toBeNull();
  });
});

// ====================================================================
// findLatestNonFailed()
// ====================================================================

describe('VerificationRepository.findLatestNonFailed()', () => {
  test('returns row with nested relations when found', async () => {
    const m = createMockDb();
    const fakeRow = { id: 2, claimVerdicts: [] };
    m.findFirst.mockResolvedValue(fakeRow);

    const result = await m.repo.findLatestNonFailed('addr123');

    expect(result).toBe(fakeRow);
    expect(m.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        with: { claimVerdicts: { with: { claim: true } } },
      }),
    );
  });

  test('returns null when not found', async () => {
    const m = createMockDb();
    m.findFirst.mockResolvedValue(undefined);

    const result = await m.repo.findLatestNonFailed('missing');

    expect(result).toBeNull();
  });
});

// ====================================================================
// createForToken()
// ====================================================================

describe('VerificationRepository.createForToken()', () => {
  test('inserts with correct fields and returns the row', async () => {
    const m = createMockDb();
    const fakeRow = { id: 1, tokenAddress: 'addr123' };
    m.returning.mockResolvedValue([fakeRow]);

    const result = await m.repo.createForToken({
      address: 'addr123',
      jobId: 'job-test-1',
      tweetsUsed: ['tweet1', 'tweet2'],
      cost: { socialData: 0.01, llm: 0.02, total: 0.03 },
    });

    expect(result).toBe(fakeRow);
    const values = m.insertValues.mock.calls[0][0];
    expect(values.tokenAddress).toBe('addr123');
    expect(values.jobId).toBe('job-test-1');
    expect(values.tweetsUsed).toEqual(['tweet1', 'tweet2']);
    expect(values.cost).toEqual({ socialData: 0.01, llm: 0.02, total: 0.03 });
  });

  test('maps null tweetsUsed and cost', async () => {
    const m = createMockDb();
    m.returning.mockResolvedValue([{}]);

    await m.repo.createForToken({ address: 'addr123', jobId: 'job-test-2' });

    const values = m.insertValues.mock.calls[0][0];
    expect(values.tweetsUsed).toBeNull();
    expect(values.cost).toBeNull();
  });
});

// ====================================================================
// deleteById()
// ====================================================================

describe('VerificationRepository.deleteById()', () => {
  test('calls delete with correct id', async () => {
    const m = createMockDb();

    await m.repo.deleteById(99);

    expect(m.deleteFn).toHaveBeenCalled();
    expect(m.deleteWhere).toHaveBeenCalled();
  });
});

// ====================================================================
// markFailed()
// ====================================================================

describe('VerificationRepository.markFailed()', () => {
  test('calls update with failedAt timestamp', async () => {
    const m = createMockDb();

    await m.repo.markFailed(42);

    expect(m.update).toHaveBeenCalled();
    const setArg = m.updateSet.mock.calls[0][0];
    expect(setArg.failedAt).toBeInstanceOf(Date);
  });
});

// ====================================================================
// saveVerificationMetadata()
// ====================================================================

describe('VerificationRepository.saveVerificationMetadata()', () => {
  test('calls update with verificationId and metadata', async () => {
    const m = createMockDb();
    const metadata = { stepsUsed: 10, totalTimeMs: 5000, runId: 'run-abc', apiCost: 0.05, llmCalls: 8 };

    await m.repo.saveVerificationMetadata(42, metadata);

    expect(m.update).toHaveBeenCalled();
    const setArg = m.updateSet.mock.calls[0][0];
    expect(setArg.verificationMetadata).toBe(metadata);
  });
});
