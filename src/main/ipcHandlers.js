'use strict';

const fs = require('node:fs');
const path = require('node:path');

function wrapHandler(fn) {
  return async (event, ...args) => {
    try {
      const data = await fn(event, ...args);
      return { ok: true, data };
    } catch (err) {
      return {
        ok: false,
        error: err?.message || 'Unexpected internal error.',
        statusCode: err?.statusCode || 500,
      };
    }
  };
}

function registerIpcHandlers({
  ipcMain,
  dialog,
  shell,
  app,
  safeStorage,
  getWindow,
  ctx,
}) {
  const {
    db,
    authService,
    vaultManager,
    attachmentService,
    exportService,
    lanServer,
    switchVaultDirectory,
  } = ctx;

  function canUseDpapi() {
    try {
      return Boolean(safeStorage && safeStorage.isEncryptionAvailable());
    } catch {
      return false;
    }
  }

  function saveTrustedSessionSecret(password) {
    if (!canUseDpapi()) return false;
    const encrypted = safeStorage.encryptString(String(password)).toString('base64');
    vaultManager.saveBootstrapConfig({ trustedPassphraseEnc: encrypted });
    return true;
  }

  function clearTrustedSessionSecret() {
    vaultManager.saveBootstrapConfig({ trustedPassphraseEnc: null });
  }

  function hasTrustedSessionSecret() {
    const cfg = vaultManager.getBootstrapConfig();
    return Boolean(cfg && cfg.trustedPassphraseEnc && canUseDpapi());
  }

  function tryUnlockWithTrustedSecret() {
    const cfg = vaultManager.getBootstrapConfig();
    if (!cfg || !cfg.trustedPassphraseEnc || !canUseDpapi()) return false;
    try {
      const plain = safeStorage.decryptString(Buffer.from(cfg.trustedPassphraseEnc, 'base64'));
      const storedHash = db.getSetting('auth.passwordHash');
      const { AuthService } = require('./authService');
      if (AuthService.verifyScryptHash(plain, storedHash)) {
        return authService.unlockViaTrustedSession();
      }
      clearTrustedSessionSecret();
      return false;
    } catch {
      clearTrustedSessionSecret();
      return false;
    }
  }

  function buildBootstrapPayload() {
    const authState = authService.getAuthState();
    const site = db.getSiteProfile();
    const base = {
      appVersion: app.getVersion(),
      vaultDir: ctx.layout.vaultDir,
      authState,
      site: authState.unlocked ? site : { title: site.title, subtitle: '', author: site.author },
      trustedSessionAvailable: hasTrustedSessionSecret(),
      dpapiAvailable: canUseDpapi(),
      migrationNotice: ctx.migrationNotice || null,
    };

    if (!authState.unlocked) {
      return base;
    }

    return {
      ...base,
      counts: db.getCounts(),
      tags: db.listTags({ includePrivate: true, status: 'active' }),
      lanStatus: lanServer.getStatus(),
      lanConfig: {
        enabled: db.getSetting('lan.enabled') === 'true',
        bindHost: db.getSetting('lan.bindHost', '127.0.0.1'),
        port: Number(db.getSetting('lan.port', '3456')),
      },
      backups: vaultManager.listBackups(ctx.layout.backupsDir),
    };
  }

  ipcMain.handle(
    'app:bootstrap',
    wrapHandler(() => {
      return buildBootstrapPayload();
    })
  );

  ipcMain.handle(
    'auth:setup',
    wrapHandler((_e, payload) => {
      const { password, lockEnabled = true, rememberOnDevice = false } = payload || {};
      const state = authService.setupPassphrase(password, { lockEnabled });
      if (rememberOnDevice && lockEnabled) {
        saveTrustedSessionSecret(password);
      }
      return buildBootstrapPayload();
    })
  );

  ipcMain.handle(
    'auth:unlock',
    wrapHandler((_e, payload) => {
      const { password, rememberOnDevice = false } = payload || {};
      authService.unlock(password, 'desktop');
      if (rememberOnDevice) {
        saveTrustedSessionSecret(password);
      }
      ctx.migrationNotice = null;
      return buildBootstrapPayload();
    })
  );

  ipcMain.handle(
    'auth:unlockTrusted',
    wrapHandler(() => {
      const ok = tryUnlockWithTrustedSecret();
      if (!ok) {
        throw Object.assign(new Error('Saved Windows session unlock could not be verified.'), {
          statusCode: 401,
        });
      }
      return buildBootstrapPayload();
    })
  );

  ipcMain.handle(
    'auth:lock',
    wrapHandler(() => {
      authService.lock();
      return buildBootstrapPayload();
    })
  );

  ipcMain.handle(
    'auth:changePassword',
    wrapHandler((_e, payload) => {
      authService.requireUnlocked();
      const { currentPassword, newPassword } = payload || {};
      authService.changePassphrase(currentPassword, newPassword);
      if (hasTrustedSessionSecret()) {
        saveTrustedSessionSecret(newPassword);
      }
      return { ok: true };
    })
  );

  ipcMain.handle(
    'auth:updateSecurity',
    wrapHandler((_e, payload) => {
      authService.requireUnlocked();
      const { lockEnabled, autoLockMinutes, clearTrusted } = payload || {};
      if (clearTrusted) {
        clearTrustedSessionSecret();
      }
      authService.updateSecuritySettings({ lockEnabled, autoLockMinutes });
      return buildBootstrapPayload();
    })
  );

  ipcMain.handle(
    'auth:touch',
    wrapHandler(() => {
      authService.touchActivity();
      return { ok: true };
    })
  );

  ipcMain.handle(
    'entries:list',
    wrapHandler((_e, filter) => {
      authService.requireUnlocked();
      authService.touchActivity();
      return {
        entries: db.listEntries(filter || {}),
        counts: db.getCounts(),
        tags: db.listTags({ includePrivate: true, status: 'active' }),
      };
    })
  );

  ipcMain.handle(
    'entries:get',
    wrapHandler((_e, idOrSlug) => {
      authService.requireUnlocked();
      authService.touchActivity();
      const entry = db.getEntry(idOrSlug);
      if (!entry) {
        throw Object.assign(new Error('Entry not found.'), { statusCode: 404 });
      }
      return entry;
    })
  );

  ipcMain.handle(
    'entries:create',
    wrapHandler((_e, payload) => {
      authService.requireUnlocked();
      authService.touchActivity();
      const entry = db.createEntry(payload || {});
      return {
        entry,
        counts: db.getCounts(),
        tags: db.listTags({ includePrivate: true, status: 'active' }),
      };
    })
  );

  ipcMain.handle(
    'entries:update',
    wrapHandler((_e, { id, patch, saveRevision = true }) => {
      authService.requireUnlocked();
      authService.touchActivity();
      const entry = db.updateEntry(id, patch || {}, { saveRevision });
      return {
        entry,
        counts: db.getCounts(),
        tags: db.listTags({ includePrivate: true, status: 'active' }),
      };
    })
  );

  ipcMain.handle(
    'entries:trash',
    wrapHandler((_e, id) => {
      authService.requireUnlocked();
      authService.touchActivity();
      const entry = db.trashEntry(id);
      return {
        entry,
        counts: db.getCounts(),
        tags: db.listTags({ includePrivate: true, status: 'active' }),
      };
    })
  );

  ipcMain.handle(
    'entries:restore',
    wrapHandler((_e, id) => {
      authService.requireUnlocked();
      authService.touchActivity();
      const entry = db.restoreEntry(id);
      return {
        entry,
        counts: db.getCounts(),
        tags: db.listTags({ includePrivate: true, status: 'active' }),
      };
    })
  );

  ipcMain.handle(
    'entries:deletePermanent',
    wrapHandler((_e, id) => {
      authService.requireUnlocked();
      authService.touchActivity();
      db.deleteEntryPermanently(id);
      return {
        counts: db.getCounts(),
        tags: db.listTags({ includePrivate: true, status: 'active' }),
      };
    })
  );

  ipcMain.handle(
    'entries:emptyTrash',
    wrapHandler(() => {
      authService.requireUnlocked();
      authService.touchActivity();
      const res = db.emptyTrash();
      return {
        ...res,
        counts: db.getCounts(),
        tags: db.listTags({ includePrivate: true, status: 'active' }),
      };
    })
  );

  ipcMain.handle(
    'entries:revisions',
    wrapHandler((_e, entryId) => {
      authService.requireUnlocked();
      return db.listRevisions(entryId);
    })
  );

  ipcMain.handle(
    'entries:restoreRevision',
    wrapHandler((_e, { entryId, revisionId }) => {
      authService.requireUnlocked();
      const entry = db.restoreRevision(entryId, revisionId);
      return {
        entry,
        counts: db.getCounts(),
        tags: db.listTags({ includePrivate: true, status: 'active' }),
      };
    })
  );

  ipcMain.handle(
    'site:update',
    wrapHandler((_e, profile) => {
      authService.requireUnlocked();
      return db.setSiteProfile(profile);
    })
  );

  ipcMain.handle(
    'attachments:pickAndSave',
    wrapHandler(async () => {
      authService.requireUnlocked();
      const win = getWindow();
      const result = await dialog.showOpenDialog(win, {
        title: 'Insert Local Image',
        properties: ['openFile'],
        filters: [
          { name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'svg'] },
        ],
      });
      if (result.canceled || !result.filePaths?.length) {
        return { canceled: true };
      }
      const saved = attachmentService.saveFromFilePath(result.filePaths[0]);
      return { canceled: false, attachment: saved };
    })
  );

  ipcMain.handle(
    'attachments:saveBytes',
    wrapHandler((_e, payload) => {
      authService.requireUnlocked();
      const { bytes, filename, mimeType } = payload || {};
      const buf = Buffer.from(bytes);
      return attachmentService.saveBuffer({ buffer: buf, filename, mimeType });
    })
  );

  ipcMain.handle(
    'vault:createBackup',
    wrapHandler(() => {
      authService.requireUnlocked();
      const destPath = vaultManager.createRollingBackup(db, ctx.layout.backupsDir, 'manual');
      return {
        createdPath: destPath,
        backups: vaultManager.listBackups(ctx.layout.backupsDir),
      };
    })
  );

  ipcMain.handle(
    'vault:openFolder',
    wrapHandler(async (_e, target = 'vault') => {
      authService.requireUnlocked();
      const dir =
        target === 'backups'
          ? ctx.layout.backupsDir
          : target === 'exports'
            ? ctx.layout.exportsDir
            : ctx.layout.vaultDir;
      await shell.openPath(dir);
      return { ok: true, dir };
    })
  );

  ipcMain.handle(
    'vault:changeLocation',
    wrapHandler(async () => {
      authService.requireUnlocked();
      const win = getWindow();
      const result = await dialog.showOpenDialog(win, {
        title: 'Choose Local Vault Folder',
        defaultPath: ctx.layout.vaultDir,
        properties: ['openDirectory', 'createDirectory'],
      });
      if (result.canceled || !result.filePaths?.length) {
        return { canceled: true };
      }
      const nextDir = result.filePaths[0];
      if (path.resolve(nextDir) === path.resolve(ctx.layout.vaultDir)) {
        return { canceled: true };
      }
      await switchVaultDirectory(nextDir);
      return { canceled: false, bootstrap: buildBootstrapPayload() };
    })
  );

  ipcMain.handle(
    'export:json',
    wrapHandler(async (_e, { includePrivate = true } = {}) => {
      authService.requireUnlocked();
      const win = getWindow();
      const stamp = new Date().toISOString().slice(0, 10);
      const res = await dialog.showSaveDialog(win, {
        title: 'Export Full Vault Archive (JSON)',
        defaultPath: path.join(ctx.layout.exportsDir, `journal-archive-${stamp}.json`),
        filters: [{ name: 'JSON Archive', extensions: ['json'] }],
      });
      if (res.canceled || !res.filePath) return { canceled: true };
      const out = exportService.exportJsonFile(res.filePath, { includePrivate });
      return { canceled: false, ...out };
    })
  );

  ipcMain.handle(
    'export:markdown',
    wrapHandler(async (_e, { includePrivate = true } = {}) => {
      authService.requireUnlocked();
      const win = getWindow();
      const res = await dialog.showOpenDialog(win, {
        title: 'Choose Folder for Markdown Vault Export',
        defaultPath: ctx.layout.exportsDir,
        properties: ['openDirectory', 'createDirectory'],
      });
      if (res.canceled || !res.filePaths?.length) return { canceled: true };
      const stamp = new Date().toISOString().slice(0, 10);
      const target = path.join(res.filePaths[0], `journal-markdown-${stamp}`);
      const out = exportService.exportMarkdownFolder(target, { includePrivate });
      await shell.openPath(out.path);
      return { canceled: false, ...out };
    })
  );

  ipcMain.handle(
    'export:staticSite',
    wrapHandler(async () => {
      authService.requireUnlocked();
      const win = getWindow();
      const res = await dialog.showOpenDialog(win, {
        title: 'Choose Folder for Offline Static HTML Site',
        defaultPath: ctx.layout.exportsDir,
        properties: ['openDirectory', 'createDirectory'],
      });
      if (res.canceled || !res.filePaths?.length) return { canceled: true };
      const stamp = new Date().toISOString().slice(0, 10);
      const target = path.join(res.filePaths[0], `journal-static-site-${stamp}`);
      const out = exportService.exportStaticSite(target);
      await shell.openPath(out.path);
      return { canceled: false, ...out };
    })
  );

  ipcMain.handle(
    'import:json',
    wrapHandler(async () => {
      authService.requireUnlocked();
      const win = getWindow();
      const res = await dialog.showOpenDialog(win, {
        title: 'Import JSON Backup Archive',
        defaultPath: ctx.layout.vaultDir,
        properties: ['openFile'],
        filters: [{ name: 'JSON Archive', extensions: ['json'] }],
      });
      if (res.canceled || !res.filePaths?.length) return { canceled: true };
      const raw = JSON.parse(fs.readFileSync(res.filePaths[0], 'utf8'));
      const result = db.importBackupBundle(raw);
      return {
        canceled: false,
        ...result,
        counts: db.getCounts(),
        tags: db.listTags({ includePrivate: true, status: 'active' }),
      };
    })
  );

  ipcMain.handle(
    'lan:start',
    wrapHandler(async (_e, payload) => {
      authService.requireUnlocked();
      const { port = 3456, bindHost = '127.0.0.1' } = payload || {};
      const status = await lanServer.start({ port, bindHost });
      db.setSetting('lan.enabled', 'true');
      db.setSetting('lan.bindHost', status.bindHost);
      db.setSetting('lan.port', String(status.port));
      return status;
    })
  );

  ipcMain.handle(
    'lan:stop',
    wrapHandler(async () => {
      authService.requireUnlocked();
      const status = await lanServer.stop();
      db.setSetting('lan.enabled', 'false');
      return status;
    })
  );

  ipcMain.handle(
    'lan:status',
    wrapHandler(() => {
      authService.requireUnlocked();
      return lanServer.getStatus();
    })
  );

  ipcMain.handle(
    'system:openExternal',
    wrapHandler(async (_e, rawUrl) => {
      const parsed = new URL(String(rawUrl || ''));
      if (!['http:', 'https:', 'mailto:'].includes(parsed.protocol)) {
        throw Object.assign(new Error('Blocked unsafe URL protocol.'), { statusCode: 400 });
      }
      await shell.openExternal(parsed.toString());
      return { ok: true };
    })
  );
}

module.exports = { registerIpcHandlers };
