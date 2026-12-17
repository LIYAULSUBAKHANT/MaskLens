import argon2 from 'argon2';
import { InvalidInputError } from '../../services/schema-scanner.service';

const MIN_PASSWORD_LENGTH = 10;
const MAX_PASSWORD_LENGTH = 128;

/**
 * Validates password length and baseline complexity without rejecting valid passphrases.
 */
export function validatePasswordStrength(password: string): void {
  if (typeof password !== 'string') {
    throw new InvalidInputError('Password must be a string.');
  }

  if (password.length < MIN_PASSWORD_LENGTH || password.length > MAX_PASSWORD_LENGTH) {
    throw new InvalidInputError(
      `Password must be between ${MIN_PASSWORD_LENGTH} and ${MAX_PASSWORD_LENGTH} characters.`
    );
  }

  // Support multi-word passphrases (>= 14 chars with whitespace) as well as standard mixed passwords
  const isPassphrase = password.trim().length >= 14 && /\s/.test(password.trim());
  if (isPassphrase) {
    return;
  }

  let charClasses = 0;
  if (/[a-z]/.test(password)) charClasses += 1;
  if (/[A-Z]/.test(password)) charClasses += 1;
  if (/\d/.test(password)) charClasses += 1;
  if (/[^A-Za-z0-9]/.test(password)) charClasses += 1;

  if (charClasses < 2) {
    throw new InvalidInputError(
      'Password must include at least two character classes (uppercase, lowercase, digits, symbols) or be a 14+ character passphrase.'
    );
  }
}

export async function hashPassword(plainPassword: string): Promise<string> {
  validatePasswordStrength(plainPassword);
  return argon2.hash(plainPassword, {
    type: argon2.argon2id,
    memoryCost: 65536,
    timeCost: 3,
    parallelism: 1,
  });
}

export async function verifyPassword(
  storedHash: string,
  candidatePassword: string
): Promise<boolean> {
  if (!storedHash || !candidatePassword) {
    return false;
  }
  try {
    return await argon2.verify(storedHash, candidatePassword);
  } catch {
    return false;
  }
}
