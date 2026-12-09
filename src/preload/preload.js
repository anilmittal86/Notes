'use strict';

const { contextBridge, ipcRenderer } = require('electron');

async function invoke(channel, payload) {
  const response = await ipcRenderer.invoke(channel, payload);
  if (!response || response.ok === false) {
    const err = new Error(response?.error || 'Operation failed.');
    err.statusCode = response?.statusCode || 500;
    throw err;
  }
  return response.data;
}

contextBridge.exposeInMainWorld('journalAPI', {
  bootstrap: () => invoke('app:bootstrap'),

  authSetup: (payload) => invoke('auth:setup', payload),
  authUnlock: (payload) => invoke('auth:unlock', payload),
  authUnlockTrusted: () => invoke('auth:unlockTrusted'),
  authLock: () => invoke('auth:lock'),
  authChangePassword: (payload) => invoke('auth:changePassword', payload),
  authUpdateSecurity: (payload) => invoke('auth:updateSecurity', payload),
  touchActivity: () => invoke('auth:touch'),

  listEntries: (filter) => invoke('entries:list', filter),
  getEntry: (idOrSlug) => invoke('entries:get', idOrSlug),
  createEntry: (payload) => invoke('entries:create', payload),
  updateEntry: (id, patch, saveRevision = true) =>
    invoke('entries:update', { id, patch, saveRevision }),
  trashEntry: (id) => invoke('entries:trash', id),
  restoreEntry: (id) => invoke('entries:restore', id),
  deleteEntryPermanent: (id) => invoke('entries:deletePermanent', id),
  emptyTrash: () => invoke('entries:emptyTrash'),
  listRevisions: (entryId) => invoke('entries:revisions', entryId),
  restoreRevision: (entryId, revisionId) =>
    invoke('entries:restoreRevision', { entryId, revisionId }),

  updateSiteProfile: (profile) => invoke('site:update', profile),

  pickAndSaveAttachment: () => invoke('attachments:pickAndSave'),
  saveAttachmentBytes: (bytes, filename, mimeType) =>
    invoke('attachments:saveBytes', { bytes, filename, mimeType }),

  createBackup: () => invoke('vault:createBackup'),
  openVaultFolder: (target) => invoke('vault:openFolder', target),
  changeVaultLocation: () => invoke('vault:changeLocation'),

  exportJson: (opts) => invoke('export:json', opts),
  exportMarkdown: (opts) => invoke('export:markdown', opts),
  exportStaticSite: () => invoke('export:staticSite'),
  importJsonBackup: () => invoke('import:json'),

  lanStart: (opts) => invoke('lan:start', opts),
  lanStop: () => invoke('lan:stop', opts),
  lanStatus: () => invoke('lan:status'),

  openExternal: (url) => invoke('system:openExternal', url),

  onVaultLocked: (callback) => {
    const listener = () => callback();
    ipcRenderer.on('app:vault-locked', listener);
    return () => ipcRenderer.removeListener('app:vault-locked', listener);
  },
  onMenuCommand: (callback) => {
    const listener = (_event, command) => callback(command);
    ipcRenderer.on('app:menu-command', listener);
    return () => ipcRenderer.removeListener('app:menu-command', listener);
  },
});
