import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export interface StoredConnectorSecretPayload {
  apiKey?: string;
  apiKeyHeader?: string;
  bearerToken?: string;
  username?: string;
  password?: string;
  oauthAccessToken?: string;
  oauthRefreshToken?: string;
  oauthExpiresAt?: string;
  webhookSecret?: string;
  updatedAt: string;
}

interface EncryptedVaultEntry {
  iv: string;
  authTag: string;
  ciphertext: string;
  updatedAt: string;
}

const VAULT_DIR = path.resolve(process.cwd(), '.nexus_vault');
const VAULT_FILE = path.join(VAULT_DIR, 'credentials.enc.json');
const KEY_FILE = path.join(VAULT_DIR, 'vault.master.key');

let cachedMasterKey: Buffer | null = null;
const memoryFallbackStore = new Map<string, EncryptedVaultEntry>();

function ensureVaultKey(): Buffer {
  if (cachedMasterKey) return cachedMasterKey;

  const envKey = process.env.CONNECTOR_VAULT_KEY?.trim();
  if (envKey && envKey !== 'CHANGE_TO_64_HEX_OR_STRONG_SECRET') {
    cachedMasterKey = crypto.createHash('sha256').update(envKey, 'utf8').digest();
    return cachedMasterKey;
  }

  try {
    if (!fs.existsSync(VAULT_DIR)) {
      fs.mkdirSync(VAULT_DIR, { recursive: true, mode: 0o700 });
    }
    if (fs.existsSync(KEY_FILE)) {
      const hex = fs.readFileSync(KEY_FILE, 'utf8').trim();
      if (/^[0-9a-f]{64}$/i.test(hex)) {
        cachedMasterKey = Buffer.from(hex, 'hex');
        return cachedMasterKey;
      }
    }
    const generated = crypto.randomBytes(32);
    fs.writeFileSync(KEY_FILE, generated.toString('hex'), { mode: 0o600 });
    cachedMasterKey = generated;
    return cachedMasterKey;
  } catch {
    cachedMasterKey = crypto.randomBytes(32);
    return cachedMasterKey;
  }
}

function readDiskVault(): Record<string, EncryptedVaultEntry> {
  try {
    if (!fs.existsSync(VAULT_FILE)) return {};
    const raw = fs.readFileSync(VAULT_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function writeDiskVault(entries: Record<string, EncryptedVaultEntry>): void {
  try {
    if (!fs.existsSync(VAULT_DIR)) {
      fs.mkdirSync(VAULT_DIR, { recursive: true, mode: 0o700 });
    }
    fs.writeFileSync(VAULT_FILE, JSON.stringify(entries, null, 2), { mode: 0o600 });
  } catch {
    // Keep memoryFallbackStore authoritative if disk is read-only
  }
}

function credentialKey(workspaceId: string, connectorId: string): string {
  return `${workspaceId}::${connectorId}`;
}

export function encryptSecretObject(payload: StoredConnectorSecretPayload): EncryptedVaultEntry {
  const key = ensureVaultKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const plaintext = JSON.stringify(payload);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return {
    iv: iv.toString('base64'),
    authTag: authTag.toString('base64'),
    ciphertext: encrypted.toString('base64'),
    updatedAt: payload.updatedAt,
  };
}

export function decryptSecretObject(entry: EncryptedVaultEntry): StoredConnectorSecretPayload {
  const key = ensureVaultKey();
  const decipher = crypto.createDecipheriv(
    'aes-256-gcm',
    key,
    Buffer.from(entry.iv, 'base64'),
  );
  decipher.setAuthTag(Buffer.from(entry.authTag, 'base64'));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(entry.ciphertext, 'base64')),
    decipher.final(),
  ]);
  return JSON.parse(decrypted.toString('utf8')) as StoredConnectorSecretPayload;
}

export function storeConnectorCredential(
  workspaceId: string,
  connectorId: string,
  secret: Omit<StoredConnectorSecretPayload, 'updatedAt'>,
): { credentialRefId: string; updatedAt: string } {
  const updatedAt = new Date().toISOString();
  const entry = encryptSecretObject({ ...secret, updatedAt });
  const key = credentialKey(workspaceId, connectorId);
  memoryFallbackStore.set(key, entry);
  const disk = readDiskVault();
  disk[key] = entry;
  writeDiskVault(disk);
  return {
    credentialRefId: `vault_${crypto.createHash('sha256').update(key).digest('hex').slice(0, 16)}`,
    updatedAt,
  };
}

export function getConnectorCredential(
  workspaceId: string,
  connectorId: string,
): StoredConnectorSecretPayload | null {
  const key = credentialKey(workspaceId, connectorId);
  const mem = memoryFallbackStore.get(key);
  if (mem) {
    return decryptSecretObject(mem);
  }
  const disk = readDiskVault();
  if (disk[key]) {
    memoryFallbackStore.set(key, disk[key]);
    return decryptSecretObject(disk[key]);
  }
  return null;
}

export function hasConnectorCredential(workspaceId: string, connectorId: string): boolean {
  const key = credentialKey(workspaceId, connectorId);
  if (memoryFallbackStore.has(key)) return true;
  const disk = readDiskVault();
  return Boolean(disk[key]);
}

export function revokeConnectorCredential(workspaceId: string, connectorId: string): boolean {
  const key = credentialKey(workspaceId, connectorId);
  const hadMem = memoryFallbackStore.delete(key);
  const disk = readDiskVault();
  const hadDisk = Boolean(disk[key]);
  if (hadDisk) {
    delete disk[key];
    writeDiskVault(disk);
  }
  return hadMem || hadDisk;
}

export function maskSecret(secret?: string): string {
  if (!secret) return 'Not configured';
  if (secret.length <= 8) return '••••••••';
  return `${secret.slice(0, 3)}••••••${secret.slice(-3)}`;
}

export function computeWebhookHmacSignature(rawBody: string | Buffer, secret: string): string {
  const hex = crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
  return `sha256=${hex}`;
}

export function verifyWebhookHmacSignature(
  rawBody: string | Buffer,
  providedHeader: string | undefined,
  secret: string,
): boolean {
  if (!providedHeader || !secret) return false;
  const normalizedProvided = providedHeader.trim().replace(/^sha256=/i, '');
  if (!/^[0-9a-f]{64}$/i.test(normalizedProvided)) {
    return false;
  }
  const expectedHex = crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
  const a = Buffer.from(normalizedProvided.toLowerCase(), 'hex');
  const b = Buffer.from(expectedHex.toLowerCase(), 'hex');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function createSignedOAuthState(params: {
  workspaceId: string;
  connectorId: string;
  uid: string;
  providerId: string;
}): string {
  const key = ensureVaultKey();
  const payload = {
    ...params,
    nonce: crypto.randomBytes(12).toString('hex'),
    issuedAt: Date.now(),
    expiresAt: Date.now() + 10 * 60 * 1000,
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', key).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifySignedOAuthState(stateToken: string): {
  valid: boolean;
  reason?: string;
  payload?: {
    workspaceId: string;
    connectorId: string;
    uid: string;
    providerId: string;
    nonce: string;
    issuedAt: number;
    expiresAt: number;
  };
} {
  const parts = String(stateToken || '').split('.');
  if (parts.length !== 2) return { valid: false, reason: 'Malformed OAuth state token.' };
  const [encoded, sig] = parts;
  const key = ensureVaultKey();
  const expectedSig = crypto.createHmac('sha256', key).update(encoded).digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return { valid: false, reason: 'OAuth state signature verification failed.' };
  }
  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
    if (!parsed.expiresAt || Date.now() > Number(parsed.expiresAt)) {
      return { valid: false, reason: 'OAuth state token expired.' };
    }
    return { valid: true, payload: parsed };
  } catch {
    return { valid: false, reason: 'Invalid OAuth state payload.' };
  }
}
