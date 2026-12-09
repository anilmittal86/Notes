import { escapeHtml, hydrateIcons } from '../markdownRenderer.js';

export function showConfirmDialog(
  backdrop,
  { title = 'Confirm', message = 'Are you sure?', confirmLabel = 'Confirm', danger = false }
) {
  return new Promise((resolve) => {
    backdrop.hidden = false;
    backdrop.innerHTML = `
      <div class="modal-card" role="dialog" aria-modal="true" style="max-width:410px;">
        <div class="modal-header">
          <h2 class="modal-title">${escapeHtml(title)}</h2>
          <button id="dlgCloseBtn" class="btn btn-ghost btn-icon" type="button">
            <i data-lucide="x" style="width:15px;height:15px"></i>
          </button>
        </div>
        <div class="modal-body">
          <p class="muted-text" style="font-size:0.89rem;color:var(--ink);">${escapeHtml(message)}</p>
        </div>
        <div class="modal-footer">
          <button id="dlgCancelBtn" class="btn" type="button">Cancel</button>
          <button id="dlgOkBtn" class="btn ${danger ? 'btn-danger' : 'btn-primary'}" type="button">${escapeHtml(
            confirmLabel
          )}</button>
        </div>
      </div>
    `;
    hydrateIcons(backdrop);

    const finish = (val) => {
      backdrop.hidden = true;
      backdrop.innerHTML = '';
      resolve(val);
    };

    backdrop.querySelector('#dlgCloseBtn').addEventListener('click', () => finish(false));
    backdrop.querySelector('#dlgCancelBtn').addEventListener('click', () => finish(false));
    backdrop.querySelector('#dlgOkBtn').addEventListener('click', () => finish(true));
    backdrop.onclick = (e) => {
      if (e.target === backdrop) finish(false);
    };
  });
}

export function showPromptDialog(
  backdrop,
  { title = 'Enter Value', label = 'Value', placeholder = '', initialValue = '', allowEmpty = false }
) {
  return new Promise((resolve) => {
    backdrop.hidden = false;
    backdrop.innerHTML = `
      <div class="modal-card" role="dialog" aria-modal="true" style="max-width:430px;">
        <div class="modal-header">
          <h2 class="modal-title">${escapeHtml(title)}</h2>
          <button id="prmCloseBtn" class="btn btn-ghost btn-icon" type="button">
            <i data-lucide="x" style="width:15px;height:15px"></i>
          </button>
        </div>
        <form id="prmForm">
          <div class="modal-body">
            <div class="field" style="margin-bottom:0">
              <label for="prmInput">${escapeHtml(label)}</label>
              <input id="prmInput" class="input" type="text" placeholder="${escapeHtml(
                placeholder
              )}" value="${escapeHtml(initialValue)}" ${allowEmpty ? '' : 'required'} />
            </div>
          </div>
          <div class="modal-footer">
            <button id="prmCancelBtn" class="btn" type="button">Cancel</button>
            <button class="btn btn-primary" type="submit">Apply</button>
          </div>
        </form>
      </div>
    `;
    hydrateIcons(backdrop);

    const input = backdrop.querySelector('#prmInput');
    const finish = (val) => {
      backdrop.hidden = true;
      backdrop.innerHTML = '';
      resolve(val);
    };

    backdrop.querySelector('#prmCloseBtn').addEventListener('click', () => finish(null));
    backdrop.querySelector('#prmCancelBtn').addEventListener('click', () => finish(null));
    backdrop.querySelector('#prmForm').addEventListener('submit', (e) => {
      e.preventDefault();
      const val = input.value.trim();
      finish(allowEmpty ? val : val || null);
    });
    backdrop.onclick = (e) => {
      if (e.target === backdrop) finish(null);
    };
    setTimeout(() => input.focus(), 10);
  });
}

function formatBytes(bytes) {
  if (!bytes || bytes < 1024) return `${bytes || 0} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function openSettingsModal(backdrop, state, initialTab = 'general', handlers) {
  let activeTab = initialTab || 'general';

  function close() {
    backdrop.hidden = true;
    backdrop.innerHTML = '';
  }

  function render() {
    const { site, vaultDir, authState, backups = [], lanStatus = {}, lanConfig = {}, trustedSessionAvailable } =
      state.bootstrap;

    const tabs = [
      { id: 'general', label: 'Publication' },
      { id: 'vault', label: 'Local Vault & Backups' },
      { id: 'security', label: 'Security' },
      { id: 'lan', label: 'On-Premise LAN' },
      { id: 'export', label: 'Export & Import' },
    ];

    let bodyHtml = '';
    if (activeTab === 'general') {
      bodyHtml = `
        <form id="siteProfileForm">
          <div class="field">
            <label for="cfgTitle">Publication / Journal Title</label>
            <input id="cfgTitle" class="input" type="text" maxlength="80" required value="${escapeHtml(site.title)}" />
          </div>
          <div class="field">
            <label for="cfgSubtitle">Subtitle / Epigraph</label>
            <input id="cfgSubtitle" class="input" type="text" maxlength="200" value="${escapeHtml(site.subtitle)}" />
          </div>
          <div class="field">
            <label for="cfgAuthor">Author Name</label>
            <input id="cfgAuthor" class="input" type="text" maxlength="80" value="${escapeHtml(site.author)}" />
          </div>
          <p id="generalErr" class="form-error" hidden></p>
          <div style="display:flex;justify-content:flex-end;">
            <button class="btn btn-primary" type="submit">Save Profile</button>
          </div>
        </form>
      `;
    } else if (activeTab === 'vault') {
      bodyHtml = `
        <div class="card-box">
          <h4>Local Vault Directory</h4>
          <p class="muted-text">All entries, FTS5 search indexes, revisions, and pasted images are stored offline in this folder.</p>
          <div class="mono-path">${escapeHtml(vaultDir)}</div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <button id="btnOpenVaultDir" class="btn btn-sm" type="button">Open Folder</button>
            <button id="btnChangeVaultDir" class="btn btn-sm" type="button">Change Vault Folder…</button>
          </div>
        </div>

        <div class="card-box">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
            <div>
              <h4>Rolling SQLite Backups</h4>
              <p class="muted-text">Hot compacted SQLite snapshots stored in <code>backups/</code>.</p>
            </div>
            <button id="btnCreateBackupNow" class="btn btn-primary btn-sm" type="button">Backup Now</button>
          </div>
          <div class="backup-list">
            ${
              backups.length > 0
                ? backups
                    .map(
                      (b) => `
                  <div class="backup-row">
                    <span>${escapeHtml(b.name)}</span>
                    <span style="color:var(--ink-muted)">${escapeHtml(formatBytes(b.sizeBytes))}</span>
                  </div>`
                    )
                    .join('')
                : '<p class="muted-text" style="padding:8px 0;">No backup snapshots yet.</p>'
            }
          </div>
        </div>
      `;
    } else if (activeTab === 'security') {
      bodyHtml = `
        <div class="card-box">
          <h4>Vault Lock Policy</h4>
          <label class="checkbox-row">
            <input id="secLockEnabled" type="checkbox" ${authState.lockEnabled ? 'checked' : ''} />
            <span>Require passphrase on app launch</span>
          </label>
          <div class="field" style="margin-top:10px;">
            <label for="secAutoLock">Auto-Lock After Inactivity</label>
            <select id="secAutoLock" class="input">
              <option value="0" ${Number(authState.autoLockMinutes) === 0 ? 'selected' : ''}>Never</option>
              <option value="5" ${Number(authState.autoLockMinutes) === 5 ? 'selected' : ''}>5 minutes</option>
              <option value="15" ${Number(authState.autoLockMinutes) === 15 ? 'selected' : ''}>15 minutes</option>
              <option value="30" ${Number(authState.autoLockMinutes) === 30 ? 'selected' : ''}>30 minutes</option>
              <option value="60" ${Number(authState.autoLockMinutes) === 60 ? 'selected' : ''}>60 minutes</option>
            </select>
          </div>
          ${
            trustedSessionAvailable
              ? `<label class="checkbox-row">
                   <input id="secClearTrusted" type="checkbox" />
                   <span>Clear saved Windows DPAPI 1-click unlock</span>
                 </label>`
              : ''
          }
          <div style="display:flex;justify-content:flex-end;">
            <button id="btnSaveSecurity" class="btn btn-primary btn-sm" type="button">Apply Policy</button>
          </div>
        </div>

        <div class="card-box">
          <h4>Change Author Passphrase</h4>
          <form id="changePassForm">
            <div class="field">
              <label for="curPass">Current Passphrase</label>
              <input id="curPass" class="input" type="password" required />
            </div>
            <div class="field">
              <label for="nextPass">New Passphrase (min 6 chars)</label>
              <input id="nextPass" class="input" type="password" minlength="6" required />
            </div>
            <p id="securityErr" class="form-error" hidden></p>
            <div style="display:flex;justify-content:flex-end;">
              <button class="btn btn-sm" type="submit">Update Passphrase</button>
            </div>
          </form>
        </div>
      `;
    } else if (activeTab === 'lan') {
      const running = Boolean(lanStatus.running);
      const bindHost = lanStatus.running ? lanStatus.bindHost : lanConfig.bindHost || '127.0.0.1';
      const port = lanStatus.running ? lanStatus.port : lanConfig.port || 3456;

      bodyHtml = `
        <div class="card-box">
          <h4>On-Premise Read-Only LAN Reader</h4>
          <p class="muted-text">
            Optional offline HTTP reader for your local home Wi-Fi or office intranet. Only entries marked <strong>Public</strong> are ever visible; private thoughts, dreams, and editing remain strictly locked inside this desktop app.
          </p>

          <div class="field" style="margin-top:12px;">
            <label for="lanHostSelect">Network Scope</label>
            <select id="lanHostSelect" class="input">
              <option value="127.0.0.1" ${bindHost === '127.0.0.1' ? 'selected' : ''}>This Computer Only (127.0.0.1)</option>
              <option value="0.0.0.0" ${bindHost === '0.0.0.0' ? 'selected' : ''}>Local Network / On-Prem LAN (0.0.0.0)</option>
            </select>
          </div>

          <div class="field">
            <label for="lanPortInput">Port</label>
            <input id="lanPortInput" class="input" type="number" min="1024" max="65535" value="${escapeHtml(
              String(port)
            )}" />
          </div>

          <p id="lanErr" class="form-error" hidden></p>

          <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;margin-top:12px;">
            <span style="font-family:var(--font-mono);font-size:0.78rem;color:${
              running ? 'var(--public-ink)' : 'var(--ink-muted)'
            }">
              Status: ${running ? `LIVE on port ${lanStatus.port}` : 'Stopped (Zero open ports)'}
            </span>
            <div style="display:flex;gap:8px;">
              ${
                running
                  ? `<button id="btnLanStop" class="btn btn-danger btn-sm" type="button">Stop Server</button>
                     <button id="btnLanStart" class="btn btn-primary btn-sm" type="button">Restart / Apply</button>`
                  : `<button id="btnLanStart" class="btn btn-primary btn-sm" type="button">Start LAN Reader</button>`
              }
            </div>
          </div>

          ${
            running && lanStatus.urls?.length
              ? `<div style="margin-top:12px;">
                   <div style="font-size:0.78rem;font-weight:600;margin-bottom:4px;">Available Local URLs:</div>
                   ${lanStatus.urls
                     .map(
                       (u) =>
                         `<div class="mono-path" style="display:flex;justify-content:space-between;align-items:center;margin:4px 0;">
                            <span>${escapeHtml(u)}</span>
                            <button class="btn btn-sm" type="button" data-open-lan-url="${escapeHtml(u)}">Open</button>
                          </div>`
                     )
                     .join('')}
                 </div>`
              : ''
          }
        </div>
      `;
    } else if (activeTab === 'export') {
      bodyHtml = `
        <div class="card-box">
          <h4>Export Full JSON Archive</h4>
          <p class="muted-text">Portable JSON snapshot of all entries (public + private) and site metadata.</p>
          <div style="margin-top:10px;">
            <button id="btnExportJson" class="btn btn-sm" type="button">Export JSON Backup…</button>
          </div>
        </div>

        <div class="card-box">
          <h4>Export Plain Markdown Folder</h4>
          <p class="muted-text">Writes clean <code>.md</code> files with YAML frontmatter plus copied image attachments — zero vendor lock-in.</p>
          <div style="margin-top:10px;">
            <button id="btnExportMd" class="btn btn-sm" type="button">Export Markdown Folder…</button>
          </div>
        </div>

        <div class="card-box">
          <h4>Export Offline Static HTML Site</h4>
          <p class="muted-text">Builds a zero-internet HTML/CSS website containing strictly your <strong>Public</strong> entries, ready for any on-prem intranet or USB drive.</p>
          <div style="margin-top:10px;">
            <button id="btnExportStatic" class="btn btn-primary btn-sm" type="button">Build Static HTML Site…</button>
          </div>
        </div>

        <div class="card-box">
          <h4>Import JSON Archive</h4>
          <p class="muted-text">Merge entries from a previous JSON backup without overwriting existing IDs.</p>
          <div style="margin-top:10px;">
            <button id="btnImportJson" class="btn btn-sm" type="button">Import JSON File…</button>
          </div>
        </div>
      `;
    }

    backdrop.hidden = false;
    backdrop.innerHTML = `
      <div class="modal-card modal-lg" role="dialog" aria-modal="true" aria-label="Vault Control Center">
        <div class="modal-header">
          <h2 class="modal-title">Vault & On-Prem Control Center</h2>
          <button id="settingsCloseBtn" class="btn btn-ghost btn-icon" type="button">
            <i data-lucide="x" style="width:16px;height:16px"></i>
          </button>
        </div>

        <div class="settings-tabs">
          ${tabs
            .map(
              (t) =>
                `<button class="settings-tab ${activeTab === t.id ? 'is-active' : ''}" type="button" data-stab="${
                  t.id
                }">${t.label}</button>`
            )
            .join('')}
        </div>

        <div class="modal-body">${bodyHtml}</div>
      </div>
    `;
    hydrateIcons(backdrop);

    backdrop.querySelector('#settingsCloseBtn').addEventListener('click', close);
    backdrop.onclick = (e) => {
      if (e.target === backdrop) close();
    };
    backdrop.querySelectorAll('[data-stab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        activeTab = btn.dataset.stab;
        render();
      });
    });

    // Tab-specific listeners
    backdrop.querySelector('#siteProfileForm')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const errEl = backdrop.querySelector('#generalErr');
      errEl.hidden = true;
      try {
        await handlers.onSaveProfile({
          title: backdrop.querySelector('#cfgTitle').value,
          subtitle: backdrop.querySelector('#cfgSubtitle').value,
          author: backdrop.querySelector('#cfgAuthor').value,
        });
      } catch (err) {
        errEl.textContent = err.message;
        errEl.hidden = false;
      }
    });

    backdrop.querySelector('#btnOpenVaultDir')?.addEventListener('click', () => handlers.onOpenVaultFolder('vault'));
    backdrop.querySelector('#btnChangeVaultDir')?.addEventListener('click', async () => {
      const changed = await handlers.onChangeVaultLocation();
      if (changed) render();
    });
    backdrop.querySelector('#btnCreateBackupNow')?.addEventListener('click', async () => {
      await handlers.onCreateBackup();
      render();
    });

    backdrop.querySelector('#btnSaveSecurity')?.addEventListener('click', async () => {
      await handlers.onUpdateSecurity({
        lockEnabled: backdrop.querySelector('#secLockEnabled').checked,
        autoLockMinutes: Number(backdrop.querySelector('#secAutoLock').value),
        clearTrusted: Boolean(backdrop.querySelector('#secClearTrusted')?.checked),
      });
      render();
    });

    backdrop.querySelector('#changePassForm')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const errEl = backdrop.querySelector('#securityErr');
      errEl.hidden = true;
      try {
        await handlers.onChangePassword({
          currentPassword: backdrop.querySelector('#curPass').value,
          newPassword: backdrop.querySelector('#nextPass').value,
        });
        backdrop.querySelector('#curPass').value = '';
        backdrop.querySelector('#nextPass').value = '';
      } catch (err) {
        errEl.textContent = err.message;
        errEl.hidden = false;
      }
    });

    backdrop.querySelector('#btnLanStart')?.addEventListener('click', async () => {
      const errEl = backdrop.querySelector('#lanErr');
      errEl.hidden = true;
      try {
        await handlers.onLanStart({
          bindHost: backdrop.querySelector('#lanHostSelect').value,
          port: Number(backdrop.querySelector('#lanPortInput').value),
        });
        render();
      } catch (err) {
        errEl.textContent = err.message;
        errEl.hidden = false;
      }
    });

    backdrop.querySelector('#btnLanStop')?.addEventListener('click', async () => {
      await handlers.onLanStop();
      render();
    });

    backdrop.querySelectorAll('[data-open-lan-url]').forEach((btn) => {
      btn.addEventListener('click', () => handlers.onOpenExternal(btn.dataset.openLanUrl));
    });

    backdrop.querySelector('#btnExportJson')?.addEventListener('click', handlers.onExportJson);
    backdrop.querySelector('#btnExportMd')?.addEventListener('click', handlers.onExportMarkdown);
    backdrop.querySelector('#btnExportStatic')?.addEventListener('click', handlers.onExportStaticSite);
    backdrop.querySelector('#btnImportJson')?.addEventListener('click', async () => {
      await handlers.onImportJson();
      render();
    });
  }

  render();
}
