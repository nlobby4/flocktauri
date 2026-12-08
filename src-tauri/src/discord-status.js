// Page side of the Discord status. main.rs injects this into the app's top window.
// A room's name is only ever sent for a public room with no password.
(function () {
  if (!window.__TAURI_INTERNALS__?.invoke) return;

  let lastSent;   // JSON of the last status handed to the app; undefined means send again
  const starts = new Map();   // room name -> when it was entered, so switching boards keeps each timer
  let browsingSince = 0;

  function enabled() {
    try {
      return JSON.parse(window.localStorage.getItem("mod_settings"))?.discordStatus !== false;
    } catch (e) {
      return true;
    }
  }

  function currentRoom() {
    const slot = window.flockRoomWorkspace?.active;
    const room = slot ? slot.client.room : window.room;
    if (!room || !(slot ? slot.connected : room.connected)) return null;
    return { room, slot };
  }

  // Everyone in room.users apart from your mirror guest, plus you (room.users leaves you out).
  function peopleCount(room, slot) {
    // Each room frame has its own guest lookup.
    const guest = (slot?.frame?.contentWindow || window).flockMirrorGuestName?.();
    const me = room.myself?.username;
    return 1 + Object.keys(room.users || {}).filter(name => name !== me && name !== guest).length;
  }

  function wantedStatus() {
    const current = currentRoom();
    if (!current) {
      starts.clear();
      browsingSince ||= Math.floor(Date.now() / 1000);
      return enabled() ? { details: "Browsing rooms", state: null, start: browsingSince } : null;
    }
    browsingSince = 0;
    const { room, slot } = current;
    if (!starts.has(room.name)) starts.set(room.name, Math.floor(Date.now() / 1000));
    const start = starts.get(room.name);
    if (!enabled()) return null;
    // room.password and the lobby's lock flag cover password rooms you got into without typing one.
    const locked = room.password || window.flockRoomWorkspace?.lockedRooms?.has(String(room.name).toLowerCase());
    if (room.private !== false || slot?.password || locked) return { details: "Drawing in a private room", state: null, start };
    const people = peopleCount(room, slot);
    return {
      details: "Currently drawing in " + room.name,
      state: people === 1 ? "1 person in the room" : people + " people in the room",
      start,
      url: "https://flockmod.com/r/" + encodeURIComponent(room.name)
    };
  }

  function update() {
    try {
      const status = wantedStatus();
      const json = JSON.stringify(status);
      if (json === lastSent) return;
      lastSent = json;
      const retry = () => { lastSent = undefined; };
      try {
        Promise.resolve(window.__TAURI_INTERNALS__.invoke("discord_status", { status })).catch(retry);
      } catch (e) {
        retry();
      }
    } catch (e) {
      console.error("Discord status failed:", e);
    }
  }

  window.setInterval(update, 5000);
})();
