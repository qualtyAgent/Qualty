import { TokenRepository } from '../../src/infrastructure/persistence/repositories/token.repository';
import { mockToken, mockTwitterProfile } from '../mocks/factories';

// Creates a TokenRepository with a mocked TypeORM Repository.
// The @InjectRepository decorator is just NestJS metadata — passing
// a mock directly to the constructor works the same as DI at runtime.
const createMockRepository = () => {
  const mockRepo = {
    save: jest.fn().mockImplementation((entity: any) => Promise.resolve(entity)),
    create: jest.fn().mockImplementation((data: any) => data),
    findOne: jest.fn(),
    update: jest.fn(),
  };

  const repo = new TokenRepository(mockRepo as any);

  return { repo, mockRepo };
};

// ====================================================================
// saveToken()
// ====================================================================

describe('TokenRepository.saveToken()', () => {
  test('calls create + save with mapped fields', async () => {
    const { repo, mockRepo } = createMockRepository();
    const websites = [{ url: 'https://testtoken.com', label: 'Website' }];
    const token = mockToken({ websites });

    await repo.saveToken(token);

    // Verify create was called with the correct field mapping
    expect(mockRepo.create).toHaveBeenCalledWith({
      address: token.address,
      symbol: token.symbol,
      name: token.name,
      image: token.image || null,
      marketCap: token.marketCap,
      liquidity: token.liquidity,
      dexUrl: token.dexUrl || null,
      telegram: token.telegram || null,
      websites,
      website: token.website || null,
      twitterUrl: token.twitter ?? null,
    });
    expect(mockRepo.save).toHaveBeenCalled();
  });

  test('maps empty image to null', async () => {
    const { repo, mockRepo } = createMockRepository();
    const token = mockToken({ image: '' });

    await repo.saveToken(token);

    const createArg = mockRepo.create.mock.calls[0][0];
    expect(createArg.image).toBeNull();
  });

  test('maps empty websites array to null', async () => {
    const { repo, mockRepo } = createMockRepository();
    const token = mockToken({ websites: [] });

    await repo.saveToken(token);

    const createArg = mockRepo.create.mock.calls[0][0];
    expect(createArg.websites).toBeNull();
  });

  test('maps undefined website to null', async () => {
    const { repo, mockRepo } = createMockRepository();
    const token = mockToken({ website: undefined });

    await repo.saveToken(token);

    const createArg = mockRepo.create.mock.calls[0][0];
    expect(createArg.website).toBeNull();
  });

  test('maps undefined twitter to null', async () => {
    const { repo, mockRepo } = createMockRepository();
    const token = mockToken({ twitter: undefined });

    await repo.saveToken(token);

    const createArg = mockRepo.create.mock.calls[0][0];
    expect(createArg.twitterUrl).toBeNull();
  });
});

// ====================================================================
// findByAddress()
// ====================================================================

describe('TokenRepository.findByAddress()', () => {
  test('returns entity when found', async () => {
    const { repo, mockRepo } = createMockRepository();
    const fakeEntity = { address: 'abc123' };
    mockRepo.findOne.mockResolvedValue(fakeEntity);

    const result = await repo.findByAddress('abc123');

    expect(result).toBe(fakeEntity);
    expect(mockRepo.findOne).toHaveBeenCalledWith({ where: { address: 'abc123' } });
  });

  test('returns null when not found', async () => {
    const { repo, mockRepo } = createMockRepository();
    mockRepo.findOne.mockResolvedValue(null);

    const result = await repo.findByAddress('missing');

    expect(result).toBeNull();
  });
});

// ====================================================================
// updateTwitterProfile()
// ====================================================================

describe('TokenRepository.updateTwitterProfile()', () => {
  test('calls update with address and mapped profile fields', async () => {
    const { repo, mockRepo } = createMockRepository();
    const profile = mockTwitterProfile();

    await repo.updateTwitterProfile('addr123', profile);

    expect(mockRepo.update).toHaveBeenCalledWith('addr123', {
      twitterHandle: profile.handle,
      twitterBio: profile.bio ?? null,
      twitterFollowers: profile.followers ?? null,
    });
  });

  test('maps undefined bio and followers to null', async () => {
    const { repo, mockRepo } = createMockRepository();
    const profile = mockTwitterProfile({ bio: undefined, followers: undefined });

    await repo.updateTwitterProfile('addr123', profile);

    const updateArg = mockRepo.update.mock.calls[0][1];
    expect(updateArg.twitterBio).toBeNull();
    expect(updateArg.twitterFollowers).toBeNull();
  });
});
