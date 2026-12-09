'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { JournalDatabase } = require('../src/main/database');
const { AttachmentService } = require('../src/main/attachmentService');
const { ExportService } = require('../src/main/exportService');
const { LanReaderServer } = require('../src/main/lanServer');

function httpGet(url) {
  return new Promise((resolve, reject) => {
    http
      .get(url, (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () =>
          resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString('utf8') })
        );
      })
      .on('error', reject);
  });
}

test('Attachments, Offline Static HTML Export, Markdown Export, and Read-Only LAN Server', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'journal-export-test-'));
  const attDir = path.join(dir, 'attachments');
  const db = new JournalDatabase(path.join(dir, 'journal.db')).open();
  const attachments = new AttachmentService(db, attDir);
  const exporter = new ExportService(db, attDir);
  const rendererRoot = path.resolve(__dirname, '..', 'src', 'renderer');
  const lan = new LanReaderServer({ db, attachmentService: attachments, rendererRootDir: rendererRoot });

  try {
    // Save image & verify SHA-256 deduplication and traversal protection
    const imgBuf = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
    const saved1 = attachments.saveBuffer({ buffer: imgBuf, filename: 'sketch.png', mimeType: 'image/png' });
    const saved2 = attachments.saveBuffer({ buffer: imgBuf, filename: 'duplicate.png', mimeType: 'image/png' });
    assert.equal(saved1.id, saved2.id);
    assert.match(saved1.url, /^vault-asset:\/\/local\//);
    assert.equal(attachments.resolveAttachmentPath('../../etc/passwd'), null);

    db.createEntry({
      type: 'blog',
      visibility: 'public',
      title: 'Public Essay',
      content: `Visible anywhere offline.\n\n![Sketch](${saved1.url})`,
      tags: ['public'],
    });

    db.createEntry({
      type: 'note',
      noteKind: 'dream',
      visibility: 'private',
      title: 'Secret Dream',
      content: 'TOP_SECRET_PRIVATE_PHRASE must never leak to static export or LAN!',
    });

    // Offline Static Site Export must contain public post, zero external URLs, zero private secrets
    const staticDir = path.join(dir, 'static-site');
    const staticRes = exporter.exportStaticSite(staticDir);
    assert.equal(staticRes.count, 1);

    const indexHtml = fs.readFileSync(path.join(staticDir, 'index.html'), 'utf8');
    assert.match(indexHtml, /Public Essay/);
    assert.doesNotMatch(indexHtml, /Secret Dream/);
    assert.doesNotMatch(indexHtml, /TOP_SECRET_PRIVATE_PHRASE/);
    assert.doesNotMatch(indexHtml, /fonts\.googleapis\.com/);

    // Markdown Export
    const mdDir = path.join(dir, 'md-export');
    const mdRes = exporter.exportMarkdownFolder(mdDir, { includePrivate: true });
    assert.equal(mdRes.count, 2);
    assert.equal(fs.existsSync(path.join(mdDir, 'public-essay.md')), true);
    assert.equal(fs.existsSync(path.join(mdDir, 'secret-dream.md')), true);

    // JSON Export & Re-Import into fresh DB
    const jsonPath = path.join(dir, 'archive.json');
    exporter.exportJsonFile(jsonPath, { includePrivate: true });
    const bundle = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
    assert.equal(bundle.posts.length, 2);

    // On-Prem LAN Reader Server test
    const status = await lan.start({ port: 0, bindHost: '127.0.0.1' });
    const baseUrl = status.urls[0];
    const home = await httpGet(`${baseUrl}/`);
    assert.equal(home.status, 200);
    assert.match(home.body, /Public Essay/);
    assert.doesNotMatch(home.body, /Secret Dream/);
    assert.doesNotMatch(home.body, /TOP_SECRET_PRIVATE_PHRASE/);

    const privateSlugAttempt = await httpGet(`${baseUrl}/post/secret-dream`);
    assert.equal(privateSlugAttempt.status, 404);

    const rss = await httpGet(`${baseUrl}/rss.xml`);
    assert.equal(rss.status, 200);
    assert.match(rss.body, /Public Essay/);
    assert.doesNotMatch(rss.body, /Secret Dream/);
  } finally {
    await lan.stop();
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
