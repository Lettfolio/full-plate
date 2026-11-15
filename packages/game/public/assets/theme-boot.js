/*
 * Round 15 (C, U19): sets data-theme on <html> before the first paint, so a dark game never flashes cream.
 * A classic same-origin script (the Pages CSP is script-src 'self'; nothing inline). It only READS the settings that
 * src/lib/settings.ts writes through src/lib/storage.ts, with the same key scoping (storage.ts scopeOf: the page's
 * first path segment; until the one-time migration has run, the unscoped key). Anything wrong: light, as before.
 * src/lib/theme.ts takes over once the app runs. Tested in src/__tests__/round15.c.test.tsx.
 */
(function () {
  var root = document.documentElement, dark = false;
  try {
    var pref = "auto", key = "full-plate:settings:v1", raw = null;
    var path = location.pathname, dir = path.slice(0, path.lastIndexOf("/") + 1);
    var first = dir.split("/").filter(Boolean)[0] || "";
    try { first = decodeURIComponent(first); } catch (e) { /* keep it as it is */ }
    first = first.replace(/[^\w.-]/g, "_").slice(0, 60);
    try { raw = (first && localStorage.getItem(first + "/" + key)) || localStorage.getItem(key); } catch (e) { raw = null; }
    if (raw) { var t = JSON.parse(raw).theme; if (t === "light" || t === "dark") pref = t; }
    dark = pref === "dark" || (pref === "auto" && typeof matchMedia === "function" && matchMedia("(prefers-color-scheme: dark)").matches);
  } catch (e) { dark = false; }
  root.setAttribute("data-theme", dark ? "dark" : "light");
})();
