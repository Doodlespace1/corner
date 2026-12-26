# Corner

A private health app for the iPhone Home Screen. It reads Google Health (Fitbit Air) directly from the phone. There is no server, no analytics and no health data in these files.

- `engine.js` every formula; `node test.mjs` checks them
- `google.js` sign-in and sync, read-only
- `app.js`, `app.css`, `index.html` the screens
- `sw.js`, `manifest.webmanifest`, icons: Home Screen and offline support

Host these files on any HTTPS static site, then open the address in Safari, tap Share, Add to Home Screen. Open it from the icon before entering anything, because Safari and the icon keep separate data.
