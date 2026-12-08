// Sends links that would open a new window (chat links, gallery, help) to the default browser
// instead of a popup FlockMod window. Runs in the top page and in room frames.
(function () {
  const invoke = window.__TAURI_INTERNALS__?.invoke;
  if (!invoke || window.__flockExternalLinks) return;
  window.__flockExternalLinks = true;

  function webUrl(raw) {
    try {
      const url = new URL(String(raw), window.location.href);
      return url.protocol === "http:" || url.protocol === "https:" ? url.href : null;
    } catch (e) {
      return null;
    }
  }

  function openExternal(url) {
    try {
      Promise.resolve(invoke("open_external", { url })).catch(() => {});
    } catch (e) {}
  }

  const nativeOpen = window.open;
  window.open = function (url, target, features) {
    const web = (typeof url === "string" && url !== "") || url instanceof URL ? webUrl(url) : null;
    if (web && (target == null || target === "" || target === "_blank")) {
      openExternal(web);
      return null;
    }
    return nativeOpen.apply(this, arguments);
  };

  // Chat links point at FlockMod's redirect page; data-url holds the real address.
  function linkTarget(event) {
    const link = event.target?.closest?.("a[href]");
    if (!link) return null;
    const newWindow = link.target === "_blank" || event.button === 1 || event.ctrlKey || event.shiftKey || event.metaKey;
    if (!newWindow) return null;
    // FlockMod's buttons are <a href="#">: a link back to this page is a button, not somewhere to go.
    const raw = link.getAttribute("href") || "";
    if (raw.startsWith("#")) return null;
    const real = link.getAttribute("data-url");
    const url = (real && webUrl(real)) || webUrl(link.href);
    if (!url || url.split("#")[0] === String(window.location.href).split("#")[0]) return null;
    return url;
  }

  function onClick(event) {
    if (event.button !== 0 && event.button !== 1) return;
    const url = linkTarget(event);
    if (!url) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    openExternal(url);
  }

  window.addEventListener("click", onClick, true);
  window.addEventListener("auxclick", onClick, true);
})();
