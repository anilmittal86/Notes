'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { JournalDatabase } = require('../src/main/database');
const { VaultManager } = require('../src/main/vaultManager');

function makeTempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'journal-db-test-'));
}

test('JournalDatabase CRUD, FTS5 search, revisions, tags, trash, and hot backup', () => {
  const dir = makeTempDir();
  const dbPath = path.join(dir, 'journal.db');
  const db = new JournalDatabase(dbPath).open();

  try {
    const blog = db.createEntry({
      type: 'blog',
      visibility: 'private',
      title: 'Offline Architecture',
      content: 'Local-first software keeps SQLite WAL databases resilient.',
      tags: ['engineering', 'sqlite'],
    });

    assert.equal(blog.slug, 'offline-architecture');
    assert.equal(blog.visibility, 'private');
    assert.deepEqual(blog.tags, ['engineering', 'sqlite']);
    assert.equal(blog.wordCount, 7);

    const dream = db.createEntry({
      type: 'note',
      noteKind: 'dream',
      visibility: 'public',
      title: 'Glass Library',
      content: 'Dreamt of quiet courtyards and mechanical fountains.',
      tags: ['dreams'],
    });
    assert.equal(dream.noteKind, null);
    assert.equal(dream.visibility, 'public');

    // Full-text search
    const searchHits = db.listEntries({ search: 'resilient' });
    assert.equal(searchHits.length, 1);
    assert.equal(searchHits[0].id, blog.id);
    assert.match(searchHits[0].snippet || '', /resilient/i);

    // Update records revision history
    const updated = db.updateEntry(blog.id, {
      title: 'Offline Architecture v2',
      content: 'Local-first software keeps SQLite WAL databases resilient and fast.',
      pinned: true,
    });
    assert.equal(updated.pinned, true);
    assert.equal(updated.revisionCount, 1);

    const revisions = db.listRevisions(blog.id);
    assert.equal(revisions.length, 1);
    assert.equal(revisions[0].title, 'Offline Architecture');

    // Restore revision
    const restored = db.restoreRevision(blog.id, revisions[0].id);
    assert.equal(restored.title, 'Offline Architecture');
    assert.equal(restored.revisionCount, 2);

    // Counts & tags
    const counts = db.getCounts();
    assert.equal(counts.allActive, 2);
    assert.equal(counts.pinnedCount, 1);

    const tags = db.listTags();
    assert.equal(tags.length, 3);

    // Soft trash & restore & permanent delete
    db.trashEntry(dream.id);
    assert.equal(db.getCounts().trashedCount, 1);
    assert.equal(db.getCounts().allActive, 1);

    db.restoreEntry(dream.id);
    assert.equal(db.getCounts().trashedCount, 0);
    assert.equal(db.getCounts().allActive, 2);

    // Hot SQLite backup via VACUUM INTO
    const backupFile = path.join(dir, 'backup.db');
    db.backupTo(backupFile);
    assert.equal(fs.existsSync(backupFile), true);
    const backupDb = new JournalDatabase(backupFile).open();
    assert.equal(backupDb.getCounts().allActive, 2);
    backupDb.close();
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('VaultManager migrates legacy v1 posts.json and config.json idempotently', () => {
  const root = makeTempDir();
  const userDataDir = path.join(root, 'userData');
  const appRootDir = path.join(root, 'appRoot');
  const legacyDataDir = path.join(appRootDir, 'data');
  fs.mkdirSync(legacyDataDir, { recursive: true });

  fs.writeFileSync(
    path.join(legacyDataDir, 'config.json'),
    JSON.stringify({
      passwordHash: 'salt123:hash456',
      site: { title: 'Custom Author', subtitle: 'Notes', author: 'Anil' },
    })
  );

  fs.writeFileSync(
    path.join(legacyDataDir, 'posts.json'),
    JSON.stringify([
      {
        id: 'legacy-1',
        slug: 'first-legacy',
        type: 'blog',
        noteKind: null,
        visibility: 'private',
        title: 'Legacy Post',
        content: 'Preserved content.',
        tags: ['legacy'],
        createdAt: '2026-12-07T09:00:00.000Z',
        updatedAt: '2026-12-07T09:00:00.000Z',
        publishedAt: null,
      },
    ])
  );

  const vm = new VaultManager({ userDataDir, appRootDir });
  const layout = vm.ensureVaultLayout(vm.resolveVaultDir());
  const db = new JournalDatabase(layout.dbPath).open();

  try {
    const first = vm.migrateLegacyJsonIfNeeded(db);
    assert.equal(first.migrated, true);
    assert.equal(first.importedCount, 1);
    assert.equal(first.hadPasswordHash, true);
    assert.equal(db.getSetting('auth.passwordHash'), 'salt123:hash456');
    assert.equal(db.getSiteProfile().title, 'Custom Author');
    assert.equal(db.getEntry('legacy-1').title, 'Legacy Post');

    const second = vm.migrateLegacyJsonIfNeeded(db);
    assert.equal(second.migrated, false);

    const importedBundle = db.importBackupBundle({
      site: { title: 'Bundle Site', subtitle: 'Sub', author: 'Anil' },
      posts: [
        { id: 'legacy-1', type: 'blog', title: 'Dup', content: 'Skip' },
        { id: 'new-2', type: 'note', noteKind: 'idea', title: 'Idea Two', content: 'Fresh idea' },
      ],
    });
    assert.equal(importedBundle.added, 1);
    assert.equal(importedBundle.skipped, 1);
    assert.equal(db.getEntry('new-2').title, 'Idea Two');
  } finally {
    db.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});
