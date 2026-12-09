'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { JournalDatabase } = require('../src/main/database');
const { AuthService } = require('../src/main/authService');

test('AuthService scrypt hashing, unlock, rate limiting, auto-lock, and password change', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'journal-auth-test-'));
  const db = new JournalDatabase(path.join(dir, 'journal.db')).open();
  const auth = new AuthService(db);

  try {
    assert.equal(auth.getAuthState().needsSetup, true);
    assert.equal(auth.getAuthState().unlocked, false);

    assert.throws(() => auth.requireUnlocked(), { statusCode: 401 });

    const setupState = auth.setupPassphrase('secret-passphrase-1');
    assert.equal(setupState.needsSetup, false);
    assert.equal(setupState.unlocked, true);

    auth.lock();
    assert.equal(auth.getAuthState().unlocked, false);

    // Wrong password triggers rate limit after 8 attempts
    for (let i = 0; i < 8; i += 1) {
      assert.throws(() => auth.unlock('wrong-pass', 'desktop'), { statusCode: 401 });
    }
    assert.throws(() => auth.unlock('secret-passphrase-1', 'desktop'), { statusCode: 429 });

    // Clear rate limit via a separate key or direct unlock test
    const unlocked = auth.unlock('secret-passphrase-1', 'other-client');
    assert.equal(unlocked.unlocked, true);

    auth.changePassphrase('secret-passphrase-1', 'new-passphrase-2');
    auth.lock();
    assert.equal(auth.unlock('new-passphrase-2', 'other-client').unlocked, true);

    // Auto-lock simulation
    auth.updateSecuritySettings({ lockEnabled: true, autoLockMinutes: 5 });
    auth.lastActivityAt = Date.now() - 6 * 60 * 1000;
    assert.equal(auth.checkAutoLock(), true);
    assert.equal(auth.getAuthState().unlocked, false);
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
