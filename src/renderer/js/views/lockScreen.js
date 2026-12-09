import { escapeHtml, hydrateIcons } from '../markdownRenderer.js';

export function renderLockScreen(container, state, handlers) {
  const { authState, site, vaultDir, trustedSessionAvailable, dpapiAvailable, migrationNotice } =
    state.bootstrap;
  const isSetup = Boolean(authState?.needsSetup);

  const migrationBanner =
    migrationNotice && migrationNotice.migrated
      ? `<div class="notice-banner">
           Imported <strong>${migrationNotice.importedCount}</strong> existing entries from
           <code>${escapeHtml(migrationNotice.sourceDir)}</code> into your local SQLite vault.
           ${migrationNotice.hadPasswordHash ? 'Your existing passphrase has been preserved.' : ''}
         </div>`
      : '';

  const trustedBtn =
    !isSetup && trustedSessionAvailable
      ? `<button id="unlockTrustedBtn" class="btn" type="button" style="width:100%;margin-bottom:10px;">
           <i data-lucide="key-round" style="width:15px;height:15px"></i>
           Unlock with Saved Windows Session
         </button>`
      : '';

  container.innerHTML = `
    <div class="lock-card">
      <div class="lock-brand">
        <img src="./assets/logo.svg" alt="" />
        <div>
          <h1 class="lock-title">${escapeHtml(site?.title || 'Anil Mittal Journal')}</h1>
          <p class="lock-subtitle">
            <span class="offline-dot"></span> 100% Offline · Local SQLite Vault
          </p>
        </div>
      </div>

      ${migrationBanner}

      <p class="muted-text" style="margin-bottom:16px">
        ${
          isSetup
            ? 'Create an author passphrase to protect your private journal and local vault.'
            : 'Enter your author passphrase to unlock your local journal vault.'
        }
      </p>

      ${trustedBtn}

      <form id="lockForm">
        <div class="field">
          <label for="lockPasswordInput">${isSetup ? 'New Passphrase (min 6 characters)' : 'Author Passphrase'}</label>
          <input
            id="lockPasswordInput"
            class="input"
            type="password"
            minlength="6"
            required
            placeholder="Enter passphrase..."
            autocomplete="${isSetup ? 'new-password' : 'current-password'}"
          />
        </div>

        ${
          dpapiAvailable
            ? `<label class="checkbox-row">
                 <input id="rememberDeviceCheck" type="checkbox" />
                 <span>Enable 1-click unlock for this Windows account (DPAPI)</span>
               </label>`
            : ''
        }

        ${
          isSetup
            ? `<label class="checkbox-row">
                 <input id="enableLockCheck" type="checkbox" checked />
                 <span>Require passphrase when launching this app</span>
               </label>`
            : ''
        }

        <p id="lockError" class="form-error" hidden></p>

        <div style="margin-top:16px;display:flex;justify-content:flex-end;gap:8px;">
          <button id="lockSubmitBtn" class="btn btn-primary" type="submit" style="width:100%;padding:9px 14px;">
            <i data-lucide="${isSetup ? 'shield-check' : 'lock-open'}" style="width:15px;height:15px"></i>
            ${isSetup ? 'Create Vault & Unlock' : 'Unlock Vault'}
          </button>
        </div>
      </form>

      <div class="mono-path" style="margin-top:18px;font-size:0.7rem;color:var(--ink-muted);" title="Local Vault Directory">
        Vault: ${escapeHtml(vaultDir || '')}
      </div>
    </div>
  `;

  hydrateIcons(container);

  const form = container.querySelector('#lockForm');
  const pwdInput = container.querySelector('#lockPasswordInput');
  const errEl = container.querySelector('#lockError');
  const trustedEl = container.querySelector('#unlockTrustedBtn');

  if (trustedEl) {
    trustedEl.addEventListener('click', async () => {
      errEl.hidden = true;
      trustedEl.disabled = true;
      try {
        await handlers.onUnlockTrusted();
      } catch (err) {
        errEl.textContent = err.message;
        errEl.hidden = false;
        trustedEl.disabled = false;
      }
    });
  }

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    errEl.hidden = true;
    const password = pwdInput.value;
    const rememberOnDevice = Boolean(container.querySelector('#rememberDeviceCheck')?.checked);
    const lockEnabled = container.querySelector('#enableLockCheck')
      ? Boolean(container.querySelector('#enableLockCheck').checked)
      : true;

    try {
      if (isSetup) {
        await handlers.onSetup({ password, lockEnabled, rememberOnDevice });
      } else {
        await handlers.onUnlock({ password, rememberOnDevice });
      }
    } catch (err) {
      errEl.textContent = err.message;
      errEl.hidden = false;
      pwdInput.focus();
      pwdInput.select();
    }
  });

  setTimeout(() => pwdInput?.focus(), 20);
}
