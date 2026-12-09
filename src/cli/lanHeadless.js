'use strict';

const path = require('node:path');
const { VaultManager } = require('../main/vaultManager');
const { JournalDatabase } = require('../main/database');
const { AttachmentService } = require('../main/attachmentService');
const { LanReaderServer } = require('../main/lanServer');

async function startHeadless() {
  const appRootDir = path.resolve(__dirname, '..', '..');
  const rendererRootDir = path.resolve(__dirname, '..', 'renderer');
  const userDataDir = process.env.APPDATA
    ? path.join(process.env.APPDATA, 'anil-mittal-journal')
    : path.join(appRootDir, 'vault');

  const vaultManager = new VaultManager({
    userDataDir,
    appRootDir,
    envVaultDir: process.env.JOURNAL_VAULT_DIR || null,
  });

  const vaultDir = vaultManager.resolveVaultDir();
  const layout = vaultManager.ensureVaultLayout(vaultDir);
  const db = new JournalDatabase(layout.dbPath).open();
  vaultManager.migrateLegacyJsonIfNeeded(db);

  const attachmentService = new AttachmentService(db, layout.attachmentsDir);
  const lanServer = new LanReaderServer({ db, attachmentService, rendererRootDir });

  const port = Number(process.env.PORT) || 3456;
  const bindHost = process.env.HOST || '127.0.0.1';
  const status = await lanServer.start({ port, bindHost });

  console.log(`On-Premise LAN Reader running (read-only public entries):`);
  for (const url of status.urls) {
    console.log(`  - ${url}`);
  }
  console.log(`Vault: ${layout.vaultDir}`);

  const shutdown = async () => {
    await lanServer.stop();
    db.close();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

startHeadless().catch((err) => {
  console.error('Failed to start LAN server:', err);
  process.exit(1);
});
