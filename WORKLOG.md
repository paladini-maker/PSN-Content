- Added a versioned query string to the Modern Vimm module preload and script URL so clients do not keep the cached pre-fix JavaScript.
## Restore Vimm actions on official PSN game entries — 2026-12-25
- Fixed Classic title/region matching so one unique Vimm row is attached to all matching official PSN rows; duplicate official catalogue rows no longer suppress FOLDER/ISO.
- Added the same title/region cross-index to Modern. Matching Vimm-only rows are folded into their official PSN game entries, with the original PKG action preserved and FOLDER/ISO appended.
- Kept ambiguous title/region matches unattached rather than risking the wrong download, and removed matched Vimm duplicate cards from Modern.
- Added the Vimm ID to the Modern modal metadata cache key so previously cached metadata cannot hide newly attached actions.
- Dataset check: 5,532 official PSN game rows and 1,178 Vimm rows produced 343 title/region matches; 341 mappings were unambiguous and 2 were left unattached.
- JavaScript syntax and title/region matching checks passed. Live browser interaction and Cloudflare Worker deployment remain unverified.

## Vimm downloads moved behind the PS3 compatibility Worker — 2026-12-25
- Corrected the integration architecture: the PS3 browser now requests `proxy.ps3-pro.workers.dev/?vimm=ID&format=folder|iso&name=...`. It no longer fetches Vimm HTML, parses tokens, posts to `dl3.vimm.net`, or opens a Vimm page itself.
- Extended `.github/workers/proxy.js` with a server-side Vimm route. It fetches the item page, uses the selected `#dl-version` option (not the stale hidden default), validates the official `#dl-form` HTTPS Vimm action, submits `mediaId`, `alt=0|1`, and the current token, follows only HTTPS Vimm-owned redirects, and streams the resulting archive with Range/Content-Disposition headers.
- Preserved the existing `?url=...&name=...` generic proxy path used by PKG downloads. FOLDER and ISO remain the UI labels; Vimm's actual payload is a 7z archive containing the selected JB Folder or decrypted ISO format.
- Classic and Modern now link directly to the Worker compatibility URL. Removed the browser-side Vimm POST, hidden-iframe workaround, and direct Vimm-page fallback; the PS3 never needs to execute Vimm's JavaScript or handle its redirect chain.
- Validation: JavaScript static parsing covers all Classic inline scripts, the Modern Vimm module and the Worker module; source checks confirm selected-version parsing, alt values, Vimm-only redirect validation, Range forwarding, streamed response headers, and unchanged generic proxy behavior. No live Vimm POST/download was performed.
- Deployment boundary: this repository contains the Worker source, but GitHub Pages does not deploy Cloudflare Workers. The updated `.github/workers/proxy.js` must be deployed to the existing `proxy.ps3-pro.workers.dev` Worker in Cloudflare before the new Vimm button URLs can work. No workflow was changed or created.

