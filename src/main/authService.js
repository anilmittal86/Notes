'use strict';

const crypto = require('node:crypto');

const MAX_ATTEMPTS = 8;
const LOCKOUT_MS = 15 * 60 * 1000;
const MAX_RATE_KEYS = 256;

class AuthService {
  constructor(db) {
    this.db = db;
    this.unlocked = false;
    this.lastActivityAt = Date.now();
    this.attempts = new Map();
  }

  static hashPassword(password) {
    const pwd = String(password || '');
    if (pwd.length < 6) {
      throw Object.assign(new Error('Passphrase must be at least 6 characters.'), { statusCode: 400 });
    }
    const salt = crypto.randomBytes(16).toString('hex');
    const derived = crypto.scryptSync(pwd, salt, 64, { N: 16384, r: 8, p: 1 }).toString('hex');
    return `${salt}:${derived}`;
  }

  static verifyScryptHash(password, storedHash) {
    if (!password || typeof password !== 'string') return false;
    if (!storedHash || typeof storedHash !== 'string' || !storedHash.includes(':')) {
      return false;
    }
    const [salt, expectedHex] = storedHash.split(':');
    if (!salt || !expectedHex) return false;
    try {
      const expectedBuf = Buffer.from(expectedHex, 'hex');
      const actualBuf = crypto.scryptSync(password, salt, expectedBuf.length, { N: 16384, r: 8, p: 1 });
      if (expectedBuf.length !== actualBuf.length) return false;
      return crypto.timingSafeEqual(expectedBuf, actualBuf);
    } catch {
      return false;
    }
  }

  getAuthState() {
    const passwordHash = this.db.getSetting('auth.passwordHash');
    const lockEnabled = this.db.getSetting('auth.lockEnabled') !== 'false';
    const autoLockMinutes = Number(this.db.getSetting('auth.autoLockMinutes') || 0);
    const needsSetup = !passwordHash;

    // If vault lock is disabled (explicit user preference), treat as unlocked
    if (!needsSetup && !lockEnabled) {
      this.unlocked = true;
    }

    return {
      needsSetup,
      lockEnabled,
      autoLockMinutes,
      unlocked: this.unlocked,
    };
  }

  setupPassphrase(password, { lockEnabled = true } = {}) {
    const existing = this.db.getSetting('auth.passwordHash');
    if (existing) {
      throw Object.assign(new Error('Vault passphrase is already configured.'), { statusCode: 409 });
    }
    const hash = AuthService.hashPassword(password);
    this.db.setSetting('auth.passwordHash', hash);
    this.db.setSetting('auth.lockEnabled', lockEnabled ? 'true' : 'false');
    this.unlocked = true;
    this.touchActivity();
    return this.getAuthState();
  }

  _checkRateLimit(key = 'local') {
    const now = Date.now();
    const entry = this.attempts.get(key);
    if (!entry) return;
    if (now > entry.resetAt) {
      this.attempts.delete(key);
      return;
    }
    if (entry.count >= MAX_ATTEMPTS) {
      const minsLeft = Math.max(1, Math.ceil((entry.resetAt - now) / 60000));
      throw Object.assign(
        new Error(`Too many failed attempts. Try again in ${minsLeft} minute${minsLeft === 1 ? '' : 's'}.`),
        { statusCode: 429 }
      );
    }
  }

  _recordFailure(key = 'local') {
    if (this.attempts.size >= MAX_RATE_KEYS) {
      const oldestKey = this.attempts.keys().next().value;
      this.attempts.delete(oldestKey);
    }
    const now = Date.now();
    const entry = this.attempts.get(key);
    if (!entry || now > entry.resetAt) {
      this.attempts.set(key, { count: 1, resetAt: now + LOCKOUT_MS });
    } else {
      entry.count += 1;
    }
  }

  unlock(password, rateKey = 'local') {
    const storedHash = this.db.getSetting('auth.passwordHash');
    if (!storedHash) {
      throw Object.assign(new Error('Vault passphrase has not been configured yet.'), { statusCode: 400 });
    }

    this._checkRateLimit(rateKey);

    if (!AuthService.verifyScryptHash(password, storedHash)) {
      this._recordFailure(rateKey);
      throw Object.assign(new Error('Incorrect passphrase.'), { statusCode: 401 });
    }

    this.attempts.delete(rateKey);
    this.unlocked = true;
    this.touchActivity();
    return this.getAuthState();
  }

  unlockViaTrustedSession() {
    const storedHash = this.db.getSetting('auth.passwordHash');
    if (!storedHash) return false;
    this.unlocked = true;
    this.touchActivity();
    return true;
  }

  lock() {
    this.unlocked = false;
    return this.getAuthState();
  }

  changePassphrase(currentPassword, newPassword) {
    const storedHash = this.db.getSetting('auth.passwordHash');
    if (storedHash && !AuthService.verifyScryptHash(currentPassword, storedHash)) {
      throw Object.assign(new Error('Current passphrase is incorrect.'), { statusCode: 401 });
    }
    const nextHash = AuthService.hashPassword(newPassword);
    this.db.setSetting('auth.passwordHash', nextHash);
    this.unlocked = true;
    this.touchActivity();
    return { ok: true };
  }

  updateSecuritySettings({ lockEnabled, autoLockMinutes }) {
    if (typeof lockEnabled === 'boolean') {
      this.db.setSetting('auth.lockEnabled', lockEnabled ? 'true' : 'false');
      if (!lockEnabled) this.unlocked = true;
    }
    if (autoLockMinutes !== undefined) {
      const mins = Math.max(0, Math.min(240, Number(autoLockMinutes) || 0));
      this.db.setSetting('auth.autoLockMinutes', String(mins));
    }
    return this.getAuthState();
  }

  touchActivity() {
    this.lastActivityAt = Date.now();
  }

  checkAutoLock() {
    if (!this.unlocked) return false;
    const lockEnabled = this.db.getSetting('auth.lockEnabled') !== 'false';
    if (!lockEnabled) return false;
    const autoLockMinutes = Number(this.db.getSetting('auth.autoLockMinutes') || 0);
    if (!autoLockMinutes || autoLockMinutes <= 0) return false;

    if (Date.now() - this.lastActivityAt >= autoLockMinutes * 60 * 1000) {
      this.unlocked = false;
      return true;
    }
    return false;
  }

  requireUnlocked() {
    const state = this.getAuthState();
    if (!state.unlocked) {
      throw Object.assign(new Error('Vault is locked. Unlock to perform this action.'), { statusCode: 401 });
    }
  }
}

module.exports = { AuthService };
