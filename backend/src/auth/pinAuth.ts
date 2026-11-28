import crypto from 'node:crypto';
import type Database from 'better-sqlite3';

const DEFAULT_PIN = '1234';
const MAX_FAILED_ATTEMPTS = 5;
const LOCKOUT_MS = 30_000;
const SESSION_TTL_MS = 1000 * 60 * 60 * 8; // 8 hours

interface SessionEntry {
  expiresAt: number;
}

const activeSessions = new Map<string, SessionEntry>();
let failedAttempts = 0;
let lockoutUntil = 0;

export function hashPin(pin: string, existingSalt?: string): string {
  const salt = existingSalt || crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(pin, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPinHash(pin: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, expectedHex] = parts;
  const actualBuf = crypto.scryptSync(pin, salt, 64);
  const expectedBuf = Buffer.from(expectedHex, 'hex');
  if (actualBuf.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(actualBuf, expectedBuf);
}

export function validatePinFormat(pin: string): void {
  if (!/^\d{4,8}$/.test(pin)) {
    throw Object.assign(
      new Error('El PIN debe tener entre 4 y 8 dígitos numéricos.'),
      { statusCode: 400 }
    );
  }
}

export function ensureDefaultAdminPin(db: Database.Database): void {
  const existing = db
    .prepare("SELECT value FROM settings WHERE key = 'admin_pin_hash'")
    .get() as { value: string } | undefined;

  if (!existing) {
    const hashed = hashPin(DEFAULT_PIN);
    db.prepare(
      "INSERT OR IGNORE INTO settings (key, value) VALUES ('admin_pin_hash', ?)"
    ).run(hashed);
    db.prepare(
      "INSERT OR IGNORE INTO settings (key, value) VALUES ('admin_pin_is_default', '1')"
    ).run();
  }
}

export function isUsingDefaultPin(db: Database.Database): boolean {
  const row = db
    .prepare("SELECT value FROM settings WHERE key = 'admin_pin_is_default'")
    .get() as { value: string } | undefined;
  return row?.value === '1';
}

export function checkAdminPin(db: Database.Database, pin: string): boolean {
  const now = Date.now();
  if (lockoutUntil > now) {
    const remainingSec = Math.ceil((lockoutUntil - now) / 1000);
    throw Object.assign(
      new Error(`Demasiados intentos fallidos. Espera ${remainingSec} segundos.`),
      { statusCode: 429 }
    );
  }

  ensureDefaultAdminPin(db);
  const row = db
    .prepare("SELECT value FROM settings WHERE key = 'admin_pin_hash'")
    .get() as { value: string };

  const valid = verifyPinHash(pin, row.value);
  if (!valid) {
    failedAttempts += 1;
    if (failedAttempts >= MAX_FAILED_ATTEMPTS) {
      lockoutUntil = now + LOCKOUT_MS;
      failedAttempts = 0;
    }
    return false;
  }

  failedAttempts = 0;
  lockoutUntil = 0;
  return true;
}

export function issueAdminSession(db: Database.Database, pin: string): {
  token: string;
  expiresAt: number;
  isDefaultPin: boolean;
} {
  const ok = checkAdminPin(db, pin);
  if (!ok) {
    throw Object.assign(new Error('PIN de administrador incorrecto.'), {
      statusCode: 401,
    });
  }

  const now = Date.now();
  for (const [existingToken, entry] of activeSessions.entries()) {
    if (entry.expiresAt < now) {
      activeSessions.delete(existingToken);
    }
  }

  const token = crypto.randomBytes(24).toString('hex');
  const expiresAt = now + SESSION_TTL_MS;
  activeSessions.set(token, { expiresAt });
  return {
    token,
    expiresAt,
    isDefaultPin: isUsingDefaultPin(db),
  };
}

export function isAdminTokenValid(token: string | undefined | null): boolean {
  if (!token) return false;
  const entry = activeSessions.get(token);
  if (!entry) return false;
  if (entry.expiresAt < Date.now()) {
    activeSessions.delete(token);
    return false;
  }
  return true;
}

export function revokeAdminSession(token: string | undefined | null): void {
  if (token) {
    activeSessions.delete(token);
  }
}

export function changeAdminPin(
  db: Database.Database,
  currentPin: string,
  newPin: string
): void {
  validatePinFormat(newPin);
  const ok = checkAdminPin(db, currentPin);
  if (!ok) {
    throw Object.assign(new Error('El PIN actual ingresado es incorrecto.'), {
      statusCode: 401,
    });
  }

  if (currentPin === newPin) {
    throw Object.assign(
      new Error('El nuevo PIN debe ser diferente al PIN actual.'),
      { statusCode: 400 }
    );
  }

  const nextHash = hashPin(newPin);
  const tx = db.transaction(() => {
    db.prepare(`
      INSERT INTO settings (key, value, updated_at)
      VALUES ('admin_pin_hash', ?, datetime('now', 'localtime'))
      ON CONFLICT(key) DO UPDATE SET
        value = excluded.value,
        updated_at = datetime('now', 'localtime')
    `).run(nextHash);

    db.prepare(`
      INSERT INTO settings (key, value, updated_at)
      VALUES ('admin_pin_is_default', '0', datetime('now', 'localtime'))
      ON CONFLICT(key) DO UPDATE SET
        value = '0',
        updated_at = datetime('now', 'localtime')
    `).run();
  });

  tx();
  // Revoke all active Admin sessions so old tokens cannot be used after PIN rotation
  activeSessions.clear();
}

export function resetAuthRateLimitForTests(): void {
  failedAttempts = 0;
  lockoutUntil = 0;
  activeSessions.clear();
}
