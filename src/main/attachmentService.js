'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const ALLOWED_MIME = new Map([
  ['image/png', '.png'],
  ['image/jpeg', '.jpg'],
  ['image/jpg', '.jpg'],
  ['image/webp', '.webp'],
  ['image/gif', '.gif'],
  ['image/svg+xml', '.svg'],
]);

const EXT_TO_MIME = new Map([
  ['.png', 'image/png'],
  ['.jpg', 'image/jpeg'],
  ['.jpeg', 'image/jpeg'],
  ['.webp', 'image/webp'],
  ['.gif', 'image/gif'],
  ['.svg', 'image/svg+xml'],
]);

const MAX_ATTACHMENT_BYTES = 15 * 1024 * 1024;

class AttachmentService {
  constructor(db, attachmentsDir) {
    this.db = db;
    this.attachmentsDir = attachmentsDir;
  }

  setAttachmentsDir(nextDir) {
    this.attachmentsDir = nextDir;
    if (!fs.existsSync(this.attachmentsDir)) {
      fs.mkdirSync(this.attachmentsDir, { recursive: true });
    }
  }

  saveBuffer({ buffer, filename = 'image.png', mimeType = 'image/png' }) {
    if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
      throw Object.assign(new Error('Empty attachment data.'), { statusCode: 400 });
    }
    if (buffer.length > MAX_ATTACHMENT_BYTES) {
      throw Object.assign(new Error('Image exceeds 15 MB limit.'), { statusCode: 413 });
    }

    const extFromMime = ALLOWED_MIME.get(String(mimeType).toLowerCase());
    const extFromName = path.extname(String(filename || '')).toLowerCase();
    const resolvedExt = extFromMime || (EXT_TO_MIME.has(extFromName) ? extFromName : null);
    const resolvedMime =
      extFromMime ? mimeType.toLowerCase() : EXT_TO_MIME.get(resolvedExt || '') || null;

    if (!resolvedExt || !resolvedMime) {
      throw Object.assign(
        new Error('Unsupported image format. Supported: PNG, JPG, WebP, GIF, SVG.'),
        { statusCode: 400 }
      );
    }

    const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');
    const existing = this.db.findAttachmentBySha(sha256);
    if (existing) {
      const existingFullPath = this.resolveAttachmentPath(existing.relativePath);
      if (existingFullPath && fs.existsSync(existingFullPath)) {
        return {
          ...existing,
          url: `vault-asset://local/${existing.relativePath}`,
        };
      }
    }

    if (!fs.existsSync(this.attachmentsDir)) {
      fs.mkdirSync(this.attachmentsDir, { recursive: true });
    }

    const id = crypto.randomUUID();
    const safeName = `${id}${resolvedExt}`;
    const destPath = path.join(this.attachmentsDir, safeName);
    fs.writeFileSync(destPath, buffer);

    const record = this.db.registerAttachment({
      id,
      filename: path.basename(String(filename || safeName)).slice(0, 120),
      mimeType: resolvedMime,
      byteSize: buffer.length,
      sha256,
      relativePath: safeName,
    });

    return {
      ...record,
      url: `vault-asset://local/${record.relativePath}`,
    };
  }

  saveFromFilePath(filePath) {
    const resolved = path.resolve(filePath);
    if (!fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) {
      throw Object.assign(new Error('Selected file does not exist.'), { statusCode: 404 });
    }
    const ext = path.extname(resolved).toLowerCase();
    const mimeType = EXT_TO_MIME.get(ext);
    if (!mimeType) {
      throw Object.assign(new Error('Unsupported image file extension.'), { statusCode: 400 });
    }
    const buffer = fs.readFileSync(resolved);
    return this.saveBuffer({
      buffer,
      filename: path.basename(resolved),
      mimeType,
    });
  }

  resolveAttachmentPath(relPath) {
    const clean = String(relPath || '').replace(/^[/\\]+/, '');
    if (!clean || clean.includes('..') || clean.includes('/') || clean.includes('\\')) {
      return null;
    }
    const full = path.resolve(this.attachmentsDir, clean);
    const root = path.resolve(this.attachmentsDir) + path.sep;
    if (!full.startsWith(root)) return null;
    return full;
  }

  getMimeForFile(filePath) {
    const ext = path.extname(filePath).toLowerCase();
    return EXT_TO_MIME.get(ext) || 'application/octet-stream';
  }
}

module.exports = { AttachmentService };
