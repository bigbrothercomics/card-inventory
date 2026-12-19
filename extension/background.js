// Talks to the All Seeing Inventory backend (the Google Apps Script web app) for the Scryfall pages.
// Requests go through here so scryfall.com's own page rules never block them.
const DEFAULT_API = 'https://script.google.com/macros/s/AKfycbx6kDpKcuwVjHC_CHjK4DByEz9Z296xsLpkCoBseFcTObZBIrwS11osoetih6OHB30C1Q/exec';

// The store key lives in secret.js next to this file (it sets self.BUILT_IN_KEY). It is deliberately NOT in the public GitHub repo, and the
// updater (Update.bat) never overwrites it. The inventory only accepts the extension's few actions (add/remove copies, look up stock,
// Missing cards) with this key, so keep this folder to yourselves.
try { importScripts('secret.js'); } catch (e) { /* secret.js missing: calls will say so */ }

async function settings() {
  const s = await chrome.storage.sync.get({ who: '', api: DEFAULT_API });
  s.code = self.BUILT_IN_KEY || '';
  if (!s.api) s.api = DEFAULT_API;
  return s;
}

async function callApi(action, data) {
  const s = await settings();
  const body = JSON.stringify({ action, code: s.code, who: 'Scryfall', ...data });
  let r;
  try { r = await fetch(s.api, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body }); }
  catch (e) { return { ok: false, error: 'Could not reach the inventory. Check the internet connection' }; }
  try { return await r.json(); }
  catch (e) { return { ok: false, error: 'The inventory sent a bad reply (HTTP ' + r.status + ')' }; }
}

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (msg && msg.type === 'api') { callApi(msg.action, msg.data || {}).then(reply); return true; }
  if (msg && msg.type === 'settings') { settings().then(reply); return true; }
  if (msg && msg.type === 'setWho') { chrome.storage.sync.set({ who: String(msg.who || '').trim() }).then(() => reply({ ok: true })); return true; }
  return false;
});
