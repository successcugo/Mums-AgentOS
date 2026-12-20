import crypto from 'node:crypto';

const globalCrypto = globalThis as typeof globalThis & {
  __agentOsEphemeralKey?: Buffer;
};

function resolveEncryptionKey(): { key: Buffer; persistent: boolean } {
  const raw = process.env['OAUTH_ENCRYPTION_KEY'];
  if (raw && raw.trim().length > 0) {
    const trimmed = raw.trim();
    if (/^[a-fA-F0-9]{64}$/.test(trimmed)) {
      return { key: Buffer.from(trimmed, 'hex'), persistent: true };
    }
    try {
      const b64 = Buffer.from(trimmed, 'base64');
      if (b64.length === 32) {
        return { key: b64, persistent: true };
      }
    } catch {
      // Fall through to hash derivation
    }
    return {
      key: crypto.createHash('sha256').update(trimmed, 'utf8').digest(),
      persistent: true,
    };
  }
  if (!globalCrypto.__agentOsEphemeralKey) {
    globalCrypto.__agentOsEphemeralKey = crypto.randomBytes(32);
  }
  return { key: globalCrypto.__agentOsEphemeralKey, persistent: false };
}

export interface EncryptedBlob {
  alg: 'aes-256-gcm';
  iv: string;
  tag: string;
  ciphertext: string;
  persistentKey: boolean;
}

export function encryptSecret(plaintext: string): EncryptedBlob {
  const { key, persistent } = resolveEncryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([
    cipher.update(plaintext, 'utf8'),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();
  return {
    alg: 'aes-256-gcm',
    iv: iv.toString('base64'),
    tag: tag.toString('base64'),
    ciphertext: encrypted.toString('base64'),
    persistentKey: persistent,
  };
}

export function decryptSecret(blob: EncryptedBlob): string {
  const { key } = resolveEncryptionKey();
  const decipher = crypto.createDecipheriv(
    'aes-256-gcm',
    key,
    Buffer.from(blob.iv, 'base64'),
  );
  decipher.setAuthTag(Buffer.from(blob.tag, 'base64'));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(blob.ciphertext, 'base64')),
    decipher.final(),
  ]);
  return decrypted.toString('utf8');
}

export function sha256Hex(input: string): string {
  return crypto.createHash('sha256').update(input, 'utf8').digest('hex');
}

export function computeCanonicalPayloadHash(payload: unknown): string {
  const stableJson = canonicalize(payload);
  return `sha256:${sha256Hex(stableJson)}`;
}

function canonicalize(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((v) => canonicalize(v)).join(',')}]`;
  }
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalize(record[k])}`).join(',')}}`;
}

export function timingSafeEqualStr(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function redactSensitiveText(input: string): string {
  return input
    .replace(/(Bearer\s+)[A-Za-z0-9\-._~+/]+=*/gi, '$1[REDACTED]')
    .replace(/([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})/g, '[EMAIL_REDACTED]')
    .replace(/(sk_|pk_|ghp_|AIza)[A-Za-z0-9_\-]{8,}/g, '$1[REDACTED]');
}
