'use strict';

const fs = require('node:fs');
const path = require('node:path');

const MAX_BACKUPS = 15;

function ensureDir(dirPath) {
  if (!fs.existsSync(dirPath)) {
    fs.mkdirSync(dirPath, { recursive: true });
  }
}

function readJsonSafe(filePath, fallback = null) {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return fallback;
  }
}

function writeJsonAtomic(filePath, data) {
  ensureDir(path.dirname(filePath));
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmpPath, filePath);
}

/**
 * Resolves and manages the local Vault directory, portable detection,
 * legacy v1 JSON data migration, and rolling local database backups.
 */
class VaultManager {
  constructor({ userDataDir, appRootDir, portableExeDir = null, envVaultDir = null }) {
    this.userDataDir = userDataDir;
    this.appRootDir = appRootDir;
    this.portableExeDir = portableExeDir;
    this.envVaultDir = envVaultDir;
    this.bootstrapPath = path.join(this.userDataDir, 'vault-config.json');
  }

  resolveVaultDir() {
    if (this.envVaultDir) {
      return path.resolve(this.envVaultDir);
    }

    const bootstrap = readJsonSafe(this.bootstrapPath, {});
    if (bootstrap && bootstrap.vaultDir && typeof bootstrap.vaultDir === 'string') {
      return path.resolve(bootstrap.vaultDir);
    }

    // Portable mode: if running portable exe with an adjacent "vault" folder, honor it
    if (this.portableExeDir) {
      const portableVault = path.join(this.portableExeDir, 'vault');
      if (fs.existsSync(portableVault)) {
        return portableVault;
      }
    }

    // Check if running directly from the source project with an existing ./data directory
    const projectDataDir = path.join(this.appRootDir, 'data');
    if (fs.existsSync(projectDataDir) && fs.existsSync(path.join(projectDataDir, 'posts.json'))) {
      // Keep vault cleanly inside userData by default, while recording legacy data for first-run import
      // OR if a vault folder already exists beside the project
      const projectVault = path.join(this.appRootDir, 'vault');
      if (fs.existsSync(projectVault)) {
        return projectVault;
      }
    }

    return path.join(this.userDataDir, 'vault');
  }

  ensureVaultLayout(vaultDir) {
    ensureDir(vaultDir);
    ensureDir(path.join(vaultDir, 'attachments'));
    ensureDir(path.join(vaultDir, 'backups'));
    ensureDir(path.join(vaultDir, 'exports'));
    return {
      vaultDir,
      dbPath: path.join(vaultDir, 'journal.db'),
      attachmentsDir: path.join(vaultDir, 'attachments'),
      backupsDir: path.join(vaultDir, 'backups'),
      exportsDir: path.join(vaultDir, 'exports'),
    };
  }

  getBootstrapConfig() {
    return readJsonSafe(this.bootstrapPath, {});
  }

  saveBootstrapConfig(patch) {
    const current = this.getBootstrapConfig();
    const next = { ...current, ...patch, updatedAt: new Date().toISOString() };
    writeJsonAtomic(this.bootstrapPath, next);
    return next;
  }

  setCustomVaultDir(nextDir) {
    const resolved = path.resolve(nextDir);
    this.ensureVaultLayout(resolved);
    this.saveBootstrapConfig({ vaultDir: resolved });
    return resolved;
  }

  /**
   * Finds legacy v1 JSON data (from ./data/posts.json and ./data/config.json)
   * if the SQLite database has not yet been seeded/migrated.
   */
  findLegacyDataCandidates() {
    const candidates = [
      path.join(this.appRootDir, 'data'),
      path.join(process.cwd(), 'data'),
    ];
    if (this.portableExeDir) {
      candidates.push(path.join(this.portableExeDir, 'data'));
      candidates.push(path.resolve(this.portableExeDir, '..', 'data'));
    }

    const seen = new Set();
    for (const dir of candidates) {
      const resolved = path.resolve(dir);
      if (seen.has(resolved)) continue;
      seen.add(resolved);

      const postsPath = path.join(resolved, 'posts.json');
      const configPath = path.join(resolved, 'config.json');
      if (fs.existsSync(postsPath) || fs.existsSync(configPath)) {
        return {
          dir: resolved,
          postsPath: fs.existsSync(postsPath) ? postsPath : null,
          configPath: fs.existsSync(configPath) ? configPath : null,
        };
      }
    }
    return null;
  }

  migrateLegacyJsonIfNeeded(db) {
    const alreadyMigrated = db.getSetting('migration.v1Imported');
    if (alreadyMigrated) return { migrated: false, reason: 'already_migrated' };

    const counts = db.getCounts();
    if (counts.total > 0) {
      db.setSetting('migration.v1Imported', 'skipped_nonempty');
      return { migrated: false, reason: 'db_nonempty' };
    }

    const legacy = this.findLegacyDataCandidates();
    if (!legacy) {
      return { migrated: false, reason: 'none_found' };
    }

    const legacyConfig = legacy.configPath ? readJsonSafe(legacy.configPath, null) : null;
    const legacyPosts = legacy.postsPath ? readJsonSafe(legacy.postsPath, []) : [];

    const importedCount = db.importLegacyV1Data({
      config: legacyConfig,
      posts: Array.isArray(legacyPosts) ? legacyPosts : [],
    });

    db.setSetting('migration.v1Imported', new Date().toISOString());
    db.setSetting('migration.v1SourceDir', legacy.dir);

    return {
      migrated: true,
      sourceDir: legacy.dir,
      importedCount,
      hadPasswordHash: Boolean(legacyConfig?.passwordHash),
    };
  }

  createRollingBackup(db, backupsDir, reason = 'auto') {
    ensureDir(backupsDir);
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const safeReason = String(reason).replace(/[^a-z0-9_-]/gi, '').slice(0, 20) || 'auto';
    const destPath = path.join(backupsDir, `journal-${stamp}-${safeReason}.db`);

    db.backupTo(destPath);
    this.pruneOldBackups(backupsDir, MAX_BACKUPS);
    return destPath;
  }

  listBackups(backupsDir) {
    if (!fs.existsSync(backupsDir)) return [];
    const files = fs
      .readdirSync(backupsDir)
      .filter((name) => name.endsWith('.db') || name.endsWith('.json'))
      .map((name) => {
        const fullPath = path.join(backupsDir, name);
        const stat = fs.statSync(fullPath);
        return {
          name,
          path: fullPath,
          sizeBytes: stat.size,
          createdAt: stat.mtime.toISOString(),
        };
      })
      .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));

    return files;
  }

  pruneOldBackups(backupsDir, keepCount = MAX_BACKUPS) {
    const backups = this.listBackups(backupsDir).filter((b) => b.name.endsWith('.db'));
    for (const stale of backups.slice(keepCount)) {
      try {
        fs.unlinkSync(stale.path);
      } catch {
        // Ignore locked files during cleanup
      }
    }
  }
}

module.exports = {
  VaultManager,
  ensureDir,
  readJsonSafe,
  writeJsonAtomic,
};
