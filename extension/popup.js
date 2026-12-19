const DEFAULT_API = 'https://script.google.com/macros/s/AKfycbx6kDpKcuwVjHC_CHjK4DByEz9Z296xsLpkCoBseFcTObZBIrwS11osoetih6OHB30C1Q/exec';
const $ = id => document.getElementById(id);
chrome.storage.sync.get({ api: DEFAULT_API }, s => { $('api').value = s.api || DEFAULT_API; });
$('save').addEventListener('click', () => {
  chrome.storage.sync.set({ api: $('api').value.trim() || DEFAULT_API }, () => {
    $('msg').textContent = 'Saved. Refresh any open Scryfall tabs.';
  });
});
