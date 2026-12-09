import { escapeHtml, hydrateIcons } from '../markdownRenderer.js';

export function renderSidebar(container, state, handlers) {
  const { site, counts = {}, tags = [], lanStatus = {} } = state.bootstrap;
  const f = state.filter;

  const isNavActive = (key) => f.navKey === key && !f.tag;

  const navItem = (key, label, icon, count) => `
    <button class="nav-item ${isNavActive(key) ? 'is-active' : ''}" type="button" data-nav="${key}">
      <span class="nav-item-left">
        <i data-lucide="${icon}" style="width:15px;height:15px;flex-shrink:0"></i>
        <span>${label}</span>
      </span>
      ${count ? `<span class="nav-count">${count}</span>` : ''}
    </button>
  `;

  const tagsSection =
    tags.length > 0
      ? `
      <div class="nav-section-label">Tags</div>
      <div class="sidebar-tags">
        ${tags
          .map(
            (t) => `
          <button class="nav-item ${f.tag === t.name ? 'is-active' : ''}" type="button" data-tag="${escapeHtml(t.name)}">
            <span class="nav-item-left">
              <i data-lucide="hash" style="width:14px;height:14px;flex-shrink:0"></i>
              <span>${escapeHtml(t.name)}</span>
            </span>
            <span class="nav-count">${t.count}</span>
          </button>`
          )
          .join('')}
      </div>`
      : '';

  const lanLive = Boolean(lanStatus.running);

  container.innerHTML = `
    <div class="sidebar-brand">
      <img class="sidebar-logo" src="./assets/logo.svg" alt="" />
      <div class="sidebar-brand-meta">
        <h1 class="sidebar-brand-title" title="${escapeHtml(site?.title || '')}">${escapeHtml(
          site?.title || 'Anil Mittal'
        )}</h1>
        <div class="sidebar-brand-sub">
          <span class="offline-dot"></span>
          <span>Offline Local Vault</span>
        </div>
      </div>
    </div>

    <div style="padding:12px 12px 6px;">
      <button id="newEntryBtn" class="btn btn-primary" type="button" style="width:100%;" title="New Entry (Ctrl+N)">
        <i data-lucide="plus" style="width:15px;height:15px"></i>
        New Entry
      </button>
    </div>

    <div class="sidebar-scroll">
      <div class="nav-section-label">Library</div>
      ${navItem('all', 'All Entries', 'layers', counts.allActive)}
      ${navItem('pinned', 'Pinned', 'pin', counts.pinnedCount)}
      ${navItem('private', 'Private', 'lock', counts.privateCount)}
      ${navItem('public', 'Public', 'globe', counts.publicCount)}

      ${tagsSection}
    </div>

    <div class="sidebar-footer">
      <button id="sidebarLanBtn" class="lan-pill-btn ${lanLive ? 'is-live' : ''}" type="button" title="Configure On-Premise LAN Reader">
        <span style="display:inline-flex;align-items:center;gap:6px;">
          <i data-lucide="radio" style="width:13px;height:13px"></i>
          <span>${lanLive ? `LAN Live :${lanStatus.port}` : 'LAN Reader: Off'}</span>
        </span>
        <span style="font-family:var(--font-mono);font-size:0.68rem;">${lanLive ? 'ON' : 'OFF'}</span>
      </button>

      <div class="sidebar-footer-row">
        <button id="sidebarPaletteBtn" class="btn btn-ghost btn-sm" type="button" title="Command Palette (Ctrl+K)">
          <i data-lucide="command" style="width:13px;height:13px"></i>
          Palette
        </button>
        <div style="display:flex;gap:2px;">
          <button id="sidebarThemeBtn" class="btn btn-ghost btn-icon" type="button" title="Toggle Theme (Ctrl+Shift+D)">
            <i data-lucide="${state.theme === 'dark' ? 'sun' : 'moon'}" style="width:14px;height:14px"></i>
          </button>
          <button id="sidebarLockBtn" class="btn btn-ghost btn-icon" type="button" title="Lock Vault (Ctrl+L)">
            <i data-lucide="lock" style="width:14px;height:14px"></i>
          </button>
          <button id="sidebarSettingsBtn" class="btn btn-ghost btn-icon" type="button" title="Vault Settings (Ctrl+,)">
            <i data-lucide="settings" style="width:14px;height:14px"></i>
          </button>
        </div>
      </div>
    </div>
  `;

  hydrateIcons(container);

  container.querySelector('#newEntryBtn').addEventListener('click', handlers.onNewEntry);
  container.querySelector('#sidebarLanBtn').addEventListener('click', () => handlers.onOpenSettings('lan'));
  container.querySelector('#sidebarPaletteBtn').addEventListener('click', handlers.onOpenPalette);
  container.querySelector('#sidebarThemeBtn').addEventListener('click', handlers.onToggleTheme);
  container.querySelector('#sidebarLockBtn').addEventListener('click', handlers.onLockVault);
  container.querySelector('#sidebarSettingsBtn').addEventListener('click', () => handlers.onOpenSettings('general'));

  container.querySelectorAll('[data-nav]').forEach((btn) => {
    btn.addEventListener('click', () => handlers.onSelectNav(btn.dataset.nav));
  });

  container.querySelectorAll('[data-tag]').forEach((btn) => {
    btn.addEventListener('click', () => handlers.onSelectTag(btn.dataset.tag));
  });
}
