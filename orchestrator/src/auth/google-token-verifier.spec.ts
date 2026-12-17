import { OAuth2Client } from 'google-auth-library';
import { verificarIdTokenGoogle } from './google-token-verifier';

jest.mock('google-auth-library');

describe('verificarIdTokenGoogle', () => {
  const verifyIdTokenMock = jest.fn();
  const originalClientId = process.env.GOOGLE_CLIENT_ID;

  beforeEach(() => {
    verifyIdTokenMock.mockReset();
    (OAuth2Client as unknown as jest.Mock).mockReset().mockImplementation(
      () => ({ verifyIdToken: verifyIdTokenMock }),
    );
    process.env.GOOGLE_CLIENT_ID = 'test-client-id';
  });

  afterAll(() => {
    process.env.GOOGLE_CLIENT_ID = originalClientId;
  });

  it('returns email, googleId and emailVerified from a valid token payload', async () => {
    verifyIdTokenMock.mockResolvedValue({
      getPayload: () => ({
        email: 'a@b.com',
        sub: 'google-sub-123',
        email_verified: true,
      }),
    });

    const result = await verificarIdTokenGoogle('valid-token');

    expect(result).toEqual({
      email: 'a@b.com',
      googleId: 'google-sub-123',
      emailVerified: true,
    });
    expect(verifyIdTokenMock).toHaveBeenCalledWith({
      idToken: 'valid-token',
      audience: 'test-client-id',
    });
  });

  it('defaults emailVerified to false when the payload omits it', async () => {
    verifyIdTokenMock.mockResolvedValue({
      getPayload: () => ({ email: 'a@b.com', sub: 'google-sub-123' }),
    });

    const result = await verificarIdTokenGoogle('valid-token');

    expect(result.emailVerified).toBe(false);
  });

  it('throws when the payload is missing entirely', async () => {
    verifyIdTokenMock.mockResolvedValue({ getPayload: () => undefined });

    await expect(verificarIdTokenGoogle('valid-token')).rejects.toThrow();
  });

  it('throws when the payload is missing email or sub', async () => {
    verifyIdTokenMock.mockResolvedValue({
      getPayload: () => ({ email: 'a@b.com' }), // no sub
    });

    await expect(verificarIdTokenGoogle('valid-token')).rejects.toThrow();
  });

  it('propagates the error when verifyIdToken rejects (invalid signature, expired, wrong audience)', async () => {
    verifyIdTokenMock.mockRejectedValue(new Error('Token used too late'));

    await expect(verificarIdTokenGoogle('expired-token')).rejects.toThrow(
      'Token used too late',
    );
  });
});
