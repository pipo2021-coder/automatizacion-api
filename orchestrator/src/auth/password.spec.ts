import { hashPassword, verifyPassword } from './password';

describe('password hashing', () => {
  it('hashes a password to a bcrypt string different from the original', async () => {
    const hash = await hashPassword('correcthorsebatterystaple');

    expect(hash).not.toBe('correcthorsebatterystaple');
    expect(hash.startsWith('$2b$')).toBe(true);
  });

  it('verifies a correct password against its hash', async () => {
    const hash = await hashPassword('correcthorsebatterystaple');

    await expect(verifyPassword('correcthorsebatterystaple', hash)).resolves.toBe(
      true,
    );
  });

  it('rejects an incorrect password against a hash', async () => {
    const hash = await hashPassword('correcthorsebatterystaple');

    await expect(verifyPassword('wrong-password', hash)).resolves.toBe(false);
  });
});
