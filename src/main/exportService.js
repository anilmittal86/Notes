'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { marked } = require('marked');

function ensureDir(dirPath) {
  if (!fs.existsSync(dirPath)) {
    fs.mkdirSync(dirPath, { recursive: true });
  }
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function sanitizeMarkdownFrontmatterVal(val) {
  return String(val || '').replace(/"/g, '\\"');
}

class ExportService {
  constructor(db, attachmentsDir) {
    this.db = db;
    this.attachmentsDir = attachmentsDir;
  }

  buildJsonArchive({ includePrivate = true } = {}) {
    const site = this.db.getSiteProfile();
    const posts = this.db.listEntries({
      status: 'all',
      visibility: includePrivate ? 'all' : 'public',
      limit: 5000,
    });
    return {
      format: 'anil-mittal-journal-v2',
      exportedAt: new Date().toISOString(),
      site,
      posts,
    };
  }

  exportJsonFile(destPath, { includePrivate = true } = {}) {
    const payload = this.buildJsonArchive({ includePrivate });
    ensureDir(path.dirname(destPath));
    fs.writeFileSync(destPath, JSON.stringify(payload, null, 2), 'utf8');
    return { path: destPath, count: payload.posts.length };
  }

  exportMarkdownFolder(destDir, { includePrivate = true } = {}) {
    ensureDir(destDir);
    const posts = this.db.listEntries({
      status: 'active',
      visibility: includePrivate ? 'all' : 'public',
      limit: 5000,
    });

    for (const post of posts) {
      const frontmatter = [
        '---',
        `id: "${sanitizeMarkdownFrontmatterVal(post.id)}"`,
        `slug: "${sanitizeMarkdownFrontmatterVal(post.slug)}"`,
        `visibility: "${post.visibility}"`,
        post.title ? `title: "${sanitizeMarkdownFrontmatterVal(post.title)}"` : null,
        `tags: [${(post.tags || []).map((t) => `"${sanitizeMarkdownFrontmatterVal(t)}"`).join(', ')}]`,
        `createdAt: "${post.createdAt}"`,
        `updatedAt: "${post.updatedAt}"`,
        post.publishedAt ? `publishedAt: "${post.publishedAt}"` : null,
        '---',
        '',
      ]
        .filter((line) => line !== null)
        .join('\n');

      const body = post.title ? `# ${post.title}\n\n${post.content}\n` : `${post.content}\n`;
      const filename = `${post.slug}.md`;
      fs.writeFileSync(path.join(destDir, filename), `${frontmatter}${body}`, 'utf8');
    }

    if (this.attachmentsDir && fs.existsSync(this.attachmentsDir)) {
      const targetAtt = path.join(destDir, 'attachments');
      const files = fs.readdirSync(this.attachmentsDir);
      if (files.length > 0) {
        ensureDir(targetAtt);
        for (const f of files) {
          fs.copyFileSync(path.join(this.attachmentsDir, f), path.join(targetAtt, f));
        }
      }
    }

    return { path: destDir, count: posts.length };
  }

  /**
   * Generates a 100% self-contained, zero-internet offline Static HTML Site
   * containing only `public` + `active` entries, ready to drop on any on-prem intranet or USB drive.
   */
  exportStaticSite(destDir) {
    ensureDir(destDir);
    const postsDir = path.join(destDir, 'post');
    ensureDir(postsDir);

    const site = this.db.getSiteProfile();
    const posts = this.db.listEntries({
      status: 'active',
      visibility: 'public',
      sort: 'created',
      limit: 5000,
    });

    // Copy attachments referenced
    if (this.attachmentsDir && fs.existsSync(this.attachmentsDir)) {
      const files = fs.readdirSync(this.attachmentsDir);
      if (files.length > 0) {
        const outAtt = path.join(destDir, 'attachments');
        ensureDir(outAtt);
        for (const f of files) {
          fs.copyFileSync(path.join(this.attachmentsDir, f), path.join(outAtt, f));
        }
      }
    }

    const css = `
      :root { --bg: #faf8f5; --card: #ffffff; --ink: #1c1917; --muted: #6c655d; --border: #e6dfd5; --accent: #9a4d2e; }
      @media (prefers-color-scheme: dark) {
        :root { --bg: #141311; --card: #1b1a17; --ink: #ede9e2; --muted: #9e968b; --border: #2b2823; --accent: #d4896a; }
      }
      * { box-sizing: border-box; }
      body { margin: 0; font-family: Georgia, "Times New Roman", serif; background: var(--bg); color: var(--ink); line-height: 1.75; }
      .wrap { max-width: 720px; margin: 0 auto; padding: 48px 24px 80px; }
      header { border-bottom: 1px solid var(--border); padding-bottom: 24px; margin-bottom: 32px; }
      h1.site { margin: 0; font-size: 2.1rem; font-weight: 500; letter-spacing: -0.02em; }
      .sub { margin: 6px 0 0; color: var(--muted); font-style: italic; }
      .entry { padding: 20px 0; border-bottom: 1px solid var(--border); }
      .meta { font-family: ui-monospace, Consolas, monospace; font-size: 0.82rem; color: var(--muted); }
      .entry h2 { margin: 6px 0; font-size: 1.4rem; font-weight: 500; }
      a { color: var(--accent); text-decoration: none; }
      a:hover { text-decoration: underline; }
      .entry h2 a { color: var(--ink); }
      article img { max-width: 100%; border-radius: 8px; }
      article pre { background: var(--card); border: 1px solid var(--border); padding: 14px; border-radius: 8px; overflow-x: auto; }
      article blockquote { margin: 1.4em 0; padding-left: 18px; border-left: 2px solid var(--accent); color: var(--muted); font-style: italic; }
      footer { margin-top: 60px; padding-top: 20px; border-top: 1px solid var(--border); font-family: system-ui, sans-serif; font-size: 0.85rem; color: var(--muted); }
    `;
    fs.writeFileSync(path.join(destDir, 'style.css'), css.trim(), 'utf8');

    const renderShell = (title, bodyHtml, cssHref = 'style.css', homeHref = 'index.html') => `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(title)}</title>
  <link rel="stylesheet" href="${cssHref}" />
</head>
<body>
  <div class="wrap">
    <header>
      <h1 class="site"><a href="${homeHref}" style="color:inherit">${escapeHtml(site.title)}</a></h1>
      <p class="sub">${escapeHtml(site.subtitle)}</p>
    </header>
    ${bodyHtml}
    <footer>Offline Static Edition · ${escapeHtml(site.author)} · Generated ${new Date().toLocaleDateString()}</footer>
  </div>
</body>
</html>`;

    const entriesHtml = posts
      .map(
        (p) => `
      <div class="entry">
        <div class="meta">${escapeHtml(new Date(p.publishedAt || p.createdAt).toDateString())} · ${p.readingMinutes} min read</div>
        <h2><a href="post/${encodeURIComponent(p.slug)}.html">${escapeHtml(p.title || p.excerpt?.slice(0, 72) || 'Entry')}</a></h2>
        ${p.title && p.excerpt ? `<p style="color:var(--muted);margin:6px 0 0">${escapeHtml(p.excerpt)}</p>` : ''}
      </div>`
      )
      .join('');

    const indexBody = entriesHtml || '<p style="color:var(--muted)">No public entries published yet.</p>';

    fs.writeFileSync(
      path.join(destDir, 'index.html'),
      renderShell(site.title, indexBody, 'style.css', 'index.html'),
      'utf8'
    );

    for (const post of posts) {
      const contentHtml = marked.parse(
        String(post.content || '').replace(/vault-asset:\/\/(?:local\/)?/g, '../attachments/')
      );
      const articleHtml = `
        <p><a href="../index.html">← Back to ${escapeHtml(site.title)}</a></p>
        <article>
          <div class="meta">${escapeHtml(new Date(post.publishedAt || post.createdAt).toDateString())}${post.type === 'blog' ? ` · ${post.readingMinutes} min read` : ''}</div>
          ${post.title ? `<h1 style="font-size:2.2rem;line-height:1.2;margin:10px 0 24px">${escapeHtml(post.title)}</h1>` : ''}
          ${contentHtml}
        </article>
      `;
      fs.writeFileSync(
        path.join(postsDir, `${post.slug}.html`),
        renderShell(`${post.title || 'Note'} — ${site.title}`, articleHtml, '../style.css', '../index.html'),
        'utf8'
      );
    }

    return { path: destDir, count: posts.length };
  }
}

module.exports = { ExportService };
