// Shows who is active in a room (green dot on the user list, "(n active)" column in the join menu).
// Reads window.flockBridge and does nothing while flockBridge.connected is false.
// The helpers are pure and exported for tests/bridge-view.test.js.
(function () {
  "use strict";

  const MIN_GAP_MS = 10000, ACTIVE_MS = 30000;
  const ACTIVE_WINDOW = 15;                  // minutes

  function sinceCapture(now, at) {
    return Number.isFinite(now) && Number.isFinite(at) ? Math.max(0, (now - at) / 60000) : 0;
  }

  // Lower-case names active within the window, or null when there is no payload.
  function activeNames(payload, now) {
    if (!payload || !Array.isArray(payload.users)) return null;
    const extra = sinceCapture(now, payload.at);
    return new Set(payload.users.filter(u => u.minutes + extra <= ACTIVE_WINDOW).map(u => String(u.name).toLowerCase()));
  }

  function findRoom(rooms, name) {
    return rooms && name ? rooms.get(String(name).toLowerCase()) || null : null;
  }

  // Join menu names longer than this are cut to fit, with the full name kept in a tooltip.
  const NAME_CHARS = 20;
  const escapeText = text => String(text).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&\x23039;" })[c]);   // FlockMod's escapeHTML spelling (\x23 is "#")

  // The join menu's name cell html with the room name cut to NAME_CHARS. `html` is FlockMod's cell:
  // the escaped name, then the lock icon and the 18+ badge, which are kept.
  function shortNameHtml(name, html) {
    const full = String(name);
    const chars = [...full];
    const escaped = escapeText(full);
    if (chars.length <= NAME_CHARS || !String(html).startsWith(escaped)) return html;
    const rest = String(html).slice(escaped.length);
    return `<span class="flock-room-name" data-flock-room="${escaped}" title="${escaped}">${escapeText(chars.slice(0, NAME_CHARS).join(""))}…</span>` + rest;
  }

  // "(3 active)" for a rooms entry that has the number, otherwise nothing.
  function roomActiveText(entry) {
    return entry && Number.isFinite(entry.active15) ? `(${entry.active15} active)` : "";
  }

  // The Active column's row value: FlockMod's table sorts on it as a string and prints it as html,
  // so it is an invisible comment with the count zero-padded. Rooms with no count sort lowest.
  function activeSortKey(entry) {
    const n = entry && Number.isFinite(entry.active15) ? Math.max(0, Math.min(99999, Math.round(entry.active15))) : -1;
    return n < 0 ? "" : `<!--${String(n).padStart(5, "0")}-->`;
  }

  // A pass is needed when a section, table or row is added or removed (a rebuild or a new user).
  // Cell rewrites are not.
  function userListChanged(records) {
    const relevant = node => node.nodeType === 1 && node.matches?.("section, table, tbody, tr");
    return records.some(r => [...r.addedNodes, ...r.removedNodes].some(relevant));
  }

  const api = { userListChanged, activeNames, findRoom, roomActiveText, activeSortKey, shortNameHtml };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (typeof window === "undefined" || !window.document) return;
  window.FlockBridgeView = api;
  // Room frames load this script too; the lists live in the top window only.
  if (window !== window.top) return;

  function element(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  const connected = () => Boolean(window.flockBridge && window.flockBridge.connected);

  // Active marks: the user list and the join menu ---------------------------------------------------

  const activeData = new Map();   // lowercase room -> { payload, fetchedAt, pending }
  let roomsObserver = null, roomsBody = null;   // watches the join menu table, only while connected
  let marksOn = false, badgesOn = false, usersTimer = 0, usersObserver = null;

  function fetchActive(room, force) {
    const key = room.toLowerCase();
    let entry = activeData.get(key);
    if (!entry) activeData.set(key, entry = { payload: null, fetchedAt: 0, pending: false });
    if (entry.pending || (!force && Date.now() - entry.fetchedAt < MIN_GAP_MS)) return;
    entry.pending = true;
    entry.fetchedAt = Date.now();
    Promise.resolve(window.flockBridge.get("active", room)).catch(() => null).then(payload => {
      entry.pending = false;
      entry.payload = payload || null;
      scheduleUsers();
    });
  }

  // Every user table on screen with its room: one per section in multi-room mode, else the single list.
  function userTargets() {
    const out = [], seen = new Set();
    for (const section of document.querySelectorAll("section.flock-room-user-section")) {
      const table = section.querySelector("table");
      const heading = section.querySelector(".flock-room-user-heading");
      const room = (heading?.textContent || "").replace(/^#/, "");
      if (table && room) { out.push({ room, table, section, heading }); seen.add(table); }
    }
    const table = document.querySelector("tbody#userlist")?.closest("table");
    if (table && !seen.has(table)) {
      const workspace = window.flockRoomWorkspace;
      const room = workspace?.active?.name || workspace?.rooms?.[0]?.name || window.room?.name || "";
      if (room) out.push({ room, table, section: null, heading: null });
    }
    return out;
  }

  function clearTable(table) {
    for (const row of table.querySelectorAll("tr[data-flock-active]")) unmarkRow(row);
  }

  // The mark is an attribute on the row (FlockMod rewrites the cells, never the row); CSS draws the dot.
  function unmarkRow(row) {
    row.removeAttribute("data-flock-active");
    row.removeAttribute("title");
  }

  function markTable(target, active) {
    const { table } = target;
    const guest = typeof window.flockMirrorGuestName === "function" ? window.flockMirrorGuestName() : null;
    const skip = guest ? String(guest).toLowerCase() : "";
    const rows = [...table.querySelectorAll("tbody tr[name]")];
    for (const row of rows) {
      const key = String(row.getAttribute("name")).toLowerCase();
      const want = active.has(key) && key !== skip;
      if (want && row.getAttribute("data-flock-active") !== "1") {
        row.setAttribute("data-flock-active", "1");
        row.title = "Active in the last 15 min";
      } else if (!want && row.hasAttribute("data-flock-active")) unmarkRow(row);
    }
  }

  function applyUsers() {
    if (!connected() || typeof document.querySelectorAll !== "function") return;
    for (const target of userTargets()) {
      const entry = findRoom(window.flockBridge.rooms, target.room);
      const name = entry?.room || target.room;
      const data = activeData.get(name.toLowerCase());
      if (!data) fetchActive(name, false);
      const active = data && activeNames(data.payload, Date.now());
      if (active) { markTable(target, active); marksOn = true; }
      else clearTable(target.table);
    }
  }

  function scheduleUsers() {
    if (usersTimer) return;
    usersTimer = setTimeout(() => { usersTimer = 0; try { applyUsers(); } catch (e) { /* the page is mid-rebuild */ } }, 150);
  }

  // Runs in the observer callback itself, a microtask before the next paint, so a rebuilt list
  // never shows a frame without its dots.
  function watchUsers() {
    if (usersObserver || typeof MutationObserver !== "function" || !document.body) return;
    usersObserver = new MutationObserver(records => {
      if (!connected() || !userListChanged(records)) return;
      try { applyUsers(); } catch (e) { /* the page is mid-rebuild */ }
    });
    usersObserver.observe(document.body, { childList: true, subtree: true });
  }

  function refreshUsers() {
    if (!connected() || typeof document.querySelectorAll !== "function") return;
    try {
      watchUsers();
      for (const target of userTargets()) {
        const name = findRoom(window.flockBridge.rooms, target.room)?.room || target.room;
        fetchActive(name, true);
      }
      applyUsers();
    } catch (e) { /* the page is mid-rebuild */ }
  }

  // Join menu: an extra column after the people count, "(3 active)", for rooms that report active15.
  const ACTIVE_COL = 12;   // row index once FlockMod has put the row id in front

  // The name cell also holds the lock icon and the 18+ badge; only the room name itself counts.
  function plainRoomName(cell) {
    const cut = typeof cell.querySelector === "function" && cell.querySelector("[data-flock-room]");
    if (cut) return cut.getAttribute("data-flock-room");
    const copy = cell.cloneNode(true);
    if (typeof copy.querySelectorAll === "function") for (const extra of copy.querySelectorAll(".badge, i, svg")) extra.remove();
    return copy.textContent.trim();
  }

  // Keeps the row's sort value in step with the count shown, so a header click sorts on fresh numbers.
  function storeSortKey(row, entry) {
    const rows = window.UI?.loginDialog?.table?.rowIndex;
    const data = rows && typeof rows.get === "function" && rows.get(String(row.getAttribute("data-rowid")));
    if (Array.isArray(data) && data.length > ACTIVE_COL) data[ACTIVE_COL] = activeSortKey(entry);
  }

  function paintRooms(body) {
    const on = connected();
    for (const row of body.querySelectorAll("tr.regularRow")) {
      const cells = row.children;
      const nameCell = cells[2];
      if (!nameCell) continue;
      const old = cells[7]?.querySelector(".flock-active-badge");
      if (old) old.remove();
      const cell = cells[ACTIVE_COL];
      if (!cell) continue;
      const entry = on ? findRoom(window.flockBridge.rooms, plainRoomName(nameCell)) : null;
      if (on) storeSortKey(row, entry);
      const text = roomActiveText(entry);
      let badge = cell.querySelector(".flock-active-badge");
      if (!text) { if (badge) badge.remove(); continue; }
      if (!badge) cell.append(badge = element("span", "flock-active-badge"));
      if (badge.textContent !== text) badge.textContent = text;
      if (on) badgesOn = true;
    }
  }

  function unwatchRooms() {
    if (roomsObserver) roomsObserver.disconnect();
    roomsObserver = roomsBody = null;
  }

  function refreshRooms() {
    const body = window.UI?.loginDialog?.table?.body?.[0];
    if (!body || typeof body.querySelectorAll !== "function") return;
    if (!connected()) unwatchRooms();
    else if (roomsBody !== body && typeof MutationObserver === "function") {
      unwatchRooms();
      roomsBody = body;
      roomsObserver = new MutationObserver(() => { try { paintRooms(body); } catch (e) { /* table mid-rebuild */ } });
      roomsObserver.observe(body, { childList: true, subtree: true });
    }
    if (connected() || badgesOn) paintRooms(body);
  }

  // Wraps the join menu's roomList once per dialog, so a rebuilt UI gets wrapped again.
  const WELCOME_WIDTH = 780;   // FlockMod's 650 plus 20% leaves room for the Active column

  function widenWelcome(dialog) {
    if (dialog.flockWidened) return;
    dialog.flockWidened = true;
    if (dialog.width) dialog.width = WELCOME_WIDTH;
    const form = dialog.form;
    if (form && typeof form.width === "function" && form.width() > 0 && form.width() < WELCOME_WIDTH) {
      form.css({ width: WELCOME_WIDTH });
      if (typeof dialog.center === "function") try { dialog.center(); } catch (e) { /* keep its position */ }
    }
  }

  function wrapRoomList() {
    const dialog = window.UI?.loginDialog;
    if (!dialog) return;
    widenWelcome(dialog);
    if (typeof dialog.roomList !== "function" || dialog.roomList.flockActive) return;
    const original = dialog.roomList;
    const wrapper = function () {
      const table = this.table;
      const canWrap = table && typeof table.setHeader === "function" && typeof table.addRow === "function";
      const addColumn = canWrap && connected();
      const setHeader = canWrap && table.setHeader, addRow = canWrap && table.addRow;
      if (canWrap) {
        // Long room names push the other columns off: show the first NAME_CHARS characters.
        table.addRow = function (item, flag) {
          const row = Array.isArray(item) && item.length > 1 ? item.slice() : item;
          if (row !== item) row[1] = shortNameHtml(row[0], row[1]);
          const key = addColumn ? activeSortKey(findRoom(window.flockBridge.rooms, Array.isArray(item) ? item[0] : "")) : "";
          return addRow.call(this, addColumn ? row.concat([key]) : row, flag);
        };
      }
      if (addColumn) {
        const head = '<span class="flock-active-head" title="Active in the last 15 min">' + (typeof Icon === "function" ? new Icon("fa-users").html() : "Active") + "</span>";
        table.setHeader = function (fields) {
          const out = setHeader.call(this, fields.concat([head]));
          this.columnAlignment(ACTIVE_COL, "center");
          return out;
        };
      }
      let result;
      try { result = original.apply(this, arguments); }
      finally { if (canWrap) { table.setHeader = setHeader; table.addRow = addRow; } }
      // Kept so the list can be drawn again with the Active column once the bridge connects.
      this.flockLastRooms = arguments;
      this.flockDrewActive = addColumn || !canWrap;   // a table we can't add to is never redrawn

      try { refreshRooms(); } catch (e) { /* leave the menu as FlockMod drew it */ }
      return result;
    };
    wrapper.flockActive = true;
    dialog.roomList = wrapper;
  }

  // Back to the original UI: no dots, no summaries, no badges, nothing cached.
  function dropActiveMarks() {
    activeData.clear();
    if (usersObserver) { usersObserver.disconnect(); usersObserver = null; }
    if (marksOn && typeof document.querySelectorAll === "function") {
      marksOn = false;
      for (const row of document.querySelectorAll("tr[data-flock-active]")) unmarkRow(row);
    }
    if (badgesOn) {
      badgesOn = false;
      try { refreshRooms(); } catch (e) { /* ignore */ }
      for (const node of document.querySelectorAll(".flock-active-badge")) node.remove();
    }
    unwatchRooms();
  }

  // A list drawn while the bridge was down (say, just after leaving a room) has no Active column,
  // so painting can't add the counts. Draw it again from FlockMod's last room data.
  function redrawWithoutColumn() {
    const dialog = window.UI?.loginDialog;
    if (!dialog || !connected() || dialog.flockDrewActive !== false || !dialog.flockLastRooms) return;
    if (dialog.active === false) return;   // hidden while in a room: redraw when the welcome screen shows
    if (!dialog.roomList?.flockActive) return;
    dialog.roomList.apply(dialog, dialog.flockLastRooms);
  }

  function tick() {
    try { wrapRoomList(); } catch (e) { /* no UI yet */ }
    try { redrawWithoutColumn(); } catch (e) { /* the list is mid-rebuild */ }
    if (window.flockBridge && !connected()) dropActiveMarks();
  }

  window.addEventListener("flockbridge", () => {
    tick();
    if (!connected()) return;
    try { watchUsers(); scheduleUsers(); refreshRooms(); } catch (e) { /* the page is mid-rebuild */ }
  });
  setInterval(tick, 1000);
  setInterval(refreshUsers, ACTIVE_MS);
  tick();
})();
