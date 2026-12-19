All Seeing Inventory for Scryfall - install (Chrome)

1. Keep this folder somewhere permanent (Chrome loads it from here every time).
2. Open chrome://extensions and turn on "Developer mode" (top right).
3. Click "Load unpacked" and pick this folder (all-seeing-scryfall).
4. That's it: nothing to type. The extension has a secret key built in, so it can add and remove cards (and use Missing) without
   anyone signing in. Anyone who has this folder can therefore change the inventory, so keep it to yourselves.
   Optional: pin the extension from the puzzle-piece icon. Changes made on Scryfall show in History as "Scryfall".

Using it on scryfall.com - every card (search results and card pages) gets two bubbles:
  Top-left:
    + Add      adds one copy of exactly this printing to inventory. After that it shows  − n +1  (n = copies you added):
               +1 adds another copy each click, − takes one back off. "n in stock" underneath is the total stock.
    + Foil     (under + Add, on cards that come in regular and foil) adds one foil copy of this printing; works the same: − n +1.
               "n in stock · m foil" shows both counts.
    ▾          lists every printing of the card, each finish on its own row, with its stock and − / +
  Top-right:
    Missing    adds the card to Missing Cards (stored once, as its original printing). Shows "✓ Missing" when it's on the list; click that again to take it off.

Fast entry (version 1.1), for going down a set page in order:
  Quick mode  OFF by default. Tick "Quick mode" in the bar at the bottom-left; it then stays on for 24 hours on that computer
              and switches itself off again. While it's on:
                - a plain click on a card picture adds one copy (Shift+click = foil) instead of opening the card (Ctrl+click still opens it)
                - right-click a card picture takes one copy off (Shift+right-click = foil); the toast says what was removed
                - hover a card and press 1-9 to add that many copies at once (a playset = 4); Shift+number = foil
                - minus or Backspace takes one copy off the card you're hovering (Shift = foil)
              With it off, none of those keys or clicks do anything (the + Add buttons always work).
  Counter     bottom-left shows how many copies were added since the last Reset (shared across Scryfall tabs). Press Reset at the
              start of each box and compare the count with the box.
  The counter and quick mode are remembered per computer. Mistakes: click the card's − (or press minus in quick mode).

Changes are saved to the same inventory as the app and show up in the back office History with your name.
Missing Cards is in the back office: https://bigbrothercomics.github.io/card-inventory/admin.html

After changing any file in this folder: chrome://extensions > All Seeing Inventory > reload, then refresh Scryfall tabs.
The Codex extension's "+ Codex" button is moved a little lower on cards so both fit.

UPDATING (from GitHub)
Double-click Update.bat in this folder. It downloads the newest extension files, keeps secret.js (the store key), and opens
chrome://extensions. Press the reload arrow on the extension, then refresh Scryfall tabs. The bar at the bottom-left of Scryfall shows
the version. secret.js holds the store key and is never uploaded to GitHub; a new PC needs it copied in once (or an old copy of this folder).
