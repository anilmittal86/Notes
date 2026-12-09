'use strict';

const http = require('node:http');
const os = require('node:os');
const fs = require('node:fs');
const path = require('node:path');
const { marked } = require('marked');

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function getLanAddresses(port) {
  const urls = [`http://127.0.0.1:${port}`];
  const interfaces = os.networkInterfaces();
  for (const entries of Object.values(interfaces)) {
    if (!Array.isArray(entries)) continue;
    for (const info of entries) {
      if (info.family === 'IPv4' && !info.internal) {
        urls.push(`http://${info.address}:${port}`);
      }
    }
  }
  return urls;
}

/**
 * Optional read-only On-Premise LAN Reader Server.
 * Serves strictly `visibility = 'public' AND status = 'active'` entries.
 * Zero internet dependencies and zero mutation/private endpoints exposed.
 */
class LanReaderServer {
  constructor({ db, attachmentService, rendererRootDir }) {
    this.db = db;
    this.attachmentService = attachmentService;
    this.rendererRootDir = rendererRootDir;
    this.server = null;
    this.running = false;
    this.port = 3456;
    this.bindHost = '127.0.0.1';
  }

  getStatus() {
    const urls = this.running
      ? this.bindHost === '0.0.0.0'
        ? getLanAddresses(this.port)
        : [`http://${this.bindHost}:${this.port}`]
      : [];

    return {
      running: this.running,
      port: this.port,
      bindHost: this.bindHost,
      urls,
    };
  }

  async start({ port = 3456, bindHost = '127.0.0.1' } = {}) {
    if (this.running) {
      if (this.port === port && this.bindHost === bindHost) {
        return this.getStatus();
      }
      await this.stop();
    }

    const safeHost = bindHost === '0.0.0.0' ? '0.0.0.0' : '127.0.0.1';
    const safePort = Math.max(1024, Math.min(65535, Number(port) || 3456));

    this.server = http.createServer((req, res) => this._handleRequest(req, res));

    await new Promise((resolve, reject) => {
      const onError = (err) => {
        this.server?.removeListener('listening', onListening);
        reject(err);
      };
      const onListening = () => {
        this.server?.removeListener('error', onError);
        resolve();
      };
      this.server.once('error', onError);
      this.server.once('listening', onListening);
      this.server.listen(safePort, safeHost);
    });

    this.running = true;
    this.port = this.server.address().port;
    this.bindHost = safeHost;
    return this.getStatus();
  }

  async stop() {
    if (!this.server) {
      this.running = false;
      return this.getStatus();
    }
    const srv = this.server;
    this.server = null;
    this.running = false;
    await new Promise((resolve) => srv.close(() => resolve()));
    return this.getStatus();
  }

  _sendHtml(res, status, html) {
    res.writeHead(status, {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'none';",
    });
    res.end(html);
  }

  _serveLocalFont(res, urlPath) {
    const rel = urlPath.replace(/^\/+/, '');
    const vendorFontsRoot = path.resolve(this.rendererRootDir, 'vendor', 'fonts');
    const target = path.resolve(this.rendererRootDir, rel);
    if (!target.startsWith(vendorFontsRoot + path.sep) || !fs.existsSync(target)) {
      return false;
    }
    const ext = path.extname(target).toLowerCase();
    const mime =
      ext === '.css'
        ? 'text/css; charset=utf-8'
        : ext === '.woff2'
          ? 'font/woff2'
          : 'application/octet-stream';
    res.writeHead(200, { 'Content-Type': mime, 'Cache-Control': 'public, max-age=3600' });
    fs.createReadStream(target).pipe(res);
    return true;
  }

  _getPublicAttachmentSet(publicPosts) {
    const allowed = new Set();
    const regex = /vault-asset:\/\/(?:local\/)?([a-zA-Z0-9._-]+)/g;
    for (const p of publicPosts) {
      let m;
      while ((m = regex.exec(p.content || '')) !== null) {
        allowed.add(m[1]);
      }
    }
    return allowed;
  }

  _renderLayout(site, pageTitle, bodyHtml) {
    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(pageTitle)}</title>
  <link rel="stylesheet" href="/vendor/fonts/newsreader/wght.css" />
  <link rel="stylesheet" href="/vendor/fonts/newsreader/wght-italic.css" />
  <link rel="stylesheet" href="/vendor/fonts/inter/wght.css" />
  <link rel="stylesheet" href="/vendor/fonts/jetbrains-mono/wght.css" />
  <style>
    :root { --bg:#faf8f5; --card:#fff; --ink:#1c1917; --muted:#6b645c; --border:#e6dfd5; --accent:#9a4d2e; }
    @media (prefers-color-scheme: dark) {
      :root { --bg:#141311; --card:#1b1a17; --ink:#ede9e2; --muted:#9a9287; --border:#2b2823; --accent:#d4896a; }
    }
    * { box-sizing: border-box; }
    body { margin:0; background:var(--bg); color:var(--ink); font-family:'Inter Variable', system-ui, sans-serif; line-height:1.65; }
    .shell { max-width:780px; margin:0 auto; padding:48px 24px 72px; }
    header { display:flex; justify-content:space-between; align-items:flex-end; gap:16px; flex-wrap:wrap; border-bottom:1px solid var(--border); padding-bottom:22px; margin-bottom:32px; }
    h1.brand { margin:0; font-family:'Newsreader Variable', Georgia, serif; font-size:2.1rem; font-weight:500; letter-spacing:-0.02em; }
    h1.brand a { color:inherit; text-decoration:none; }
    .sub { margin:6px 0 0; font-family:'Newsreader Variable', Georgia, serif; font-style:italic; color:var(--muted); font-size:1.08rem; }
    .badge { font-family:'JetBrains Mono Variable', monospace; font-size:0.75rem; color:var(--muted); border:1px solid var(--border); padding:4px 10px; border-radius:999px; }
    .sec { font-size:0.76rem; text-transform:uppercase; letter-spacing:0.12em; color:var(--muted); margin:32px 0 14px; font-weight:600; }
    .post-row { padding:20px 0; border-bottom:1px solid var(--border); }
    .post-row h2 { margin:6px 0 8px; font-family:'Newsreader Variable', Georgia, serif; font-size:1.55rem; font-weight:500; }
    .post-row h2 a { color:var(--ink); text-decoration:none; }
    .post-row h2 a:hover { color:var(--accent); }
    .meta { font-family:'JetBrains Mono Variable', monospace; font-size:0.8rem; color:var(--muted); }
    .excerpt { margin:0; font-family:'Newsreader Variable', Georgia, serif; color:var(--muted); font-size:1.06rem; }
    .note-card { background:var(--card); border:1px solid var(--border); border-radius:10px; padding:18px 22px; margin-bottom:14px; }
    .prose { font-family:'Newsreader Variable', Georgia, serif; font-size:1.18rem; line-height:1.8; }
    .prose img { max-width:100%; border-radius:8px; }
    .prose blockquote { margin:1.4em 0; padding-left:18px; border-left:2px solid var(--accent); color:var(--muted); font-style:italic; }
    .prose pre { background:var(--card); border:1px solid var(--border); padding:14px; border-radius:8px; overflow-x:auto; font-family:'JetBrains Mono Variable', monospace; font-size:0.86rem; }
    .prose code { font-family:'JetBrains Mono Variable', monospace; font-size:0.85em; }
    a { color:var(--accent); }
    footer { margin-top:56px; padding-top:20px; border-top:1px solid var(--border); display:flex; justify-content:space-between; font-size:0.84rem; color:var(--muted); }
  </style>
</head>
<body>
  <div class="shell">
    <header>
      <div>
        <h1 class="brand"><a href="/">${escapeHtml(site.title)}</a></h1>
        <p class="sub">${escapeHtml(site.subtitle)}</p>
      </div>
      <span class="badge">On-Prem LAN Edition · Offline</span>
    </header>
    ${bodyHtml}
    <footer>
      <span>© ${new Date().getFullYear()} ${escapeHtml(site.author)}</span>
      <a href="/rss.xml">RSS Feed</a>
    </footer>
  </div>
</body>
</html>`;
  }

  _handleRequest(req, res) {
    try {
      if (req.method !== 'GET') {
        res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Read-only On-Premise Reader');
        return;
      }

      const reqUrl = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
      const pathname = reqUrl.pathname;

      if (pathname.startsWith('/vendor/fonts/') && this._serveLocalFont(res, pathname)) {
        return;
      }

      const site = this.db.getSiteProfile();
      const publicPosts = this.db.listEntries({
        status: 'active',
        visibility: 'public',
        sort: 'created',
        limit: 1000,
      });

      if (pathname.startsWith('/attachments/')) {
        const rel = decodeURIComponent(pathname.slice('/attachments/'.length));
        const allowedSet = this._getPublicAttachmentSet(publicPosts);
        if (!allowedSet.has(rel)) {
          res.writeHead(404);
          res.end('Not found');
          return;
        }
        const fullPath = this.attachmentService.resolveAttachmentPath(rel);
        if (!fullPath || !fs.existsSync(fullPath)) {
          res.writeHead(404);
          res.end('Not found');
          return;
        }
        res.writeHead(200, { 'Content-Type': this.attachmentService.getMimeForFile(fullPath) });
        fs.createReadStream(fullPath).pipe(res);
        return;
      }

      if (pathname === '/rss.xml') {
        const proto = 'http';
        const host = req.headers.host || `127.0.0.1:${this.port}`;
        const base = `${proto}://${host}`;
        const items = publicPosts
          .map((post) => {
            const link = `${base}/post/${encodeURIComponent(post.slug)}`;
            return `    <item>
      <title>${escapeHtml(post.title || post.excerpt?.slice(0, 72) || 'Entry')}</title>
      <link>${escapeHtml(link)}</link>
      <guid isPermaLink="true">${escapeHtml(link)}</guid>
      <pubDate>${new Date(post.publishedAt || post.createdAt).toUTCString()}</pubDate>
      <description>${escapeHtml(post.excerpt || '')}</description>
    </item>`;
          })
          .join('\n');

        const xml = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0">
  <channel>
    <title>${escapeHtml(site.title)}</title>
    <link>${escapeHtml(base)}</link>
    <description>${escapeHtml(site.subtitle)}</description>
${items}
  </channel>
</rss>`;
        res.writeHead(200, { 'Content-Type': 'application/rss+xml; charset=utf-8' });
        res.end(xml);
        return;
      }

      const postMatch = pathname.match(/^\/post\/([^/]+)\/?$/);
      if (postMatch) {
        const slug = decodeURIComponent(postMatch[1]);
        const post = publicPosts.find((p) => p.slug === slug);
        if (!post) {
          this._sendHtml(
            res,
            404,
            this._renderLayout(site, 'Not Found', '<p>Public entry not found.</p><p><a href="/">← Home</a></p>')
          );
          return;
        }
        const mdHtml = marked.parse(String(post.content || '').replace(/vault-asset:\/\/(?:local\/)?/g, '/attachments/'));
        const body = `
          <p><a href="/">← All Entries</a></p>
          <article>
            <div class="meta">${escapeHtml(new Date(post.publishedAt || post.createdAt).toDateString())}${post.type === 'blog' ? ` · ${post.readingMinutes} min read` : ''}</div>
            ${post.title ? `<h1 style="font-family:'Newsreader Variable',Georgia,serif;font-size:2.3rem;font-weight:500;line-height:1.2;margin:10px 0 22px">${escapeHtml(post.title)}</h1>` : ''}
            <div class="prose">${mdHtml}</div>
          </article>`;
        this._sendHtml(res, 200, this._renderLayout(site, `${post.title || 'Note'} — ${site.title}`, body));
        return;
      }

      if (pathname === '/') {
        const entriesHtml = publicPosts
          .map(
            (p) => `
          <div class="post-row">
            <div class="meta">${escapeHtml(new Date(p.publishedAt || p.createdAt).toDateString())} · ${p.readingMinutes} min read</div>
            <h2><a href="/post/${encodeURIComponent(p.slug)}">${escapeHtml(p.title || p.excerpt?.slice(0, 72) || 'Entry')}</a></h2>
            ${p.title && p.excerpt ? `<p class="excerpt">${escapeHtml(p.excerpt)}</p>` : ''}
          </div>`
          )
          .join('');

        const body = entriesHtml || '<p style="color:var(--muted)">No public entries published yet.</p>';
        this._sendHtml(res, 200, this._renderLayout(site, site.title, body));
        return;
      }

      this._sendHtml(
        res,
        404,
        this._renderLayout(site, 'Not Found', '<p>Page not found.</p><p><a href="/">← Home</a></p>')
      );
    } catch {
      res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Internal server error');
    }
  }
}

module.exports = { LanReaderServer };
