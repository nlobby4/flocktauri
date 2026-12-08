(function () {
  const FRAME_ATTRIBUTE = "data-flock-room-frame";
  const ROOM_LIMIT = 8;
  const BOARD_TITLE_HEIGHT = 75;
  // Native scaling truncates decimals. Keep an already normalized scale from rounding down again.
  // Larger than float error, smaller than the mod's 0.001 precise-zoom step, so truncation keeps the intended scale.
  const SCALE_EPSILON = 1e-9;
  // Smallest mirrored area a resize allows, in board pixels.
  const MIN_AREA = 16;
  // Bottom bar buttons that act on one room. The visible bar belongs to the first room, so these are
  // mirrored from, and pressed in, whichever room is active.
  const ROOM_BUTTONS = ["undoButton", "roomManagerButton", "adminConsoleButton", "registerButton", "uploadButton", "saveButton",
    "executeUndoAction", "executeRedoAction", "commitUndoHistoryButton", "clearUndoHistoryButton", "toggleUndoHistoryButton"];
  let owner = null;
  if (window !== window.top && window.frameElement?.hasAttribute(FRAME_ATTRIBUTE)) {
    owner = window.parent.flockRoomWorkspace || null;
  }
  window.flockRoomWorkspaceEmbedded = Boolean(owner);
  const mirrorFrame = Boolean(owner && window.frameElement.getAttribute(FRAME_ATTRIBUTE) === "mirror");
  // Added rooms, the background lobby client and the Mirror guest run in hidden frames. FlockMod
  // focuses text fields as it joins or opens the lobby, which would take the keyboard from the
  // visible page (and open the on-screen keyboard). Anything moved to the top page still focuses.
  if (owner) {
    const focus = HTMLElement.prototype.focus;
    HTMLElement.prototype.focus = function (...args) {
      if (this.ownerDocument !== document) return focus.apply(this, args);
    };
  }

  function element(tag, className, text) {
    const node = document.createElement(tag);
    node.className = className;
    if (text) node.textContent = text;
    if (tag === "button") node.type = "button";
    return node;
  }

  function stopClient({ socket, ui }) {
    if (socket.connected && socket.negotiated && ui.inRoom) {
      socket.send({ command: "USERSET", action: "Leave" }, true);
      socket.execFrame();
    }
    ui.warnExit = false;
    socket.canReconnect = false;
    if (socket.ws) {
      socket.ws.onopen = socket.ws.onclose = socket.ws.onerror = socket.ws.onmessage = null;
      socket.ws.close();
    }
  }

  const mirrorJoinErrors = {
    MUSTLOG: "This room requires an account.",
    INVALIDUSERNAME: "The server rejected the mirror name.",
    PWDREQUIRED: "This room requires a password.",
    PWDWRONG: "The room password didn’t work.",
    ROOMFULL: "This room is full.",
    ROOMBANNED: "The mirror is banned from this room.",
    TOOMANYCONNECTIONS: "The server refused another connection.",
    TOO_MANY_CONNECTIONS: "The server refused another connection.",
    MAXCONNECTIONS: "The server refused another connection.",
    OUTDATED: "The server requires a newer client.",
    ENCRYPTIONFAILED: "Couldn’t negotiate a connection."
  };

  function saveModSetting(key, value) {
    window.modSettings ??= {};
    window.modSettings[key] = value;
    if (typeof saveSettings === "function") saveSettings(window.modSettings);
  }

  // The area's edge and mirror lines are SVG strokes: unlike CSS boxes and
  // backgrounds, they still paint when they're a fraction of a board pixel.
  function outlineLines() {
    const shape = (tag, className, attributes) => {
      const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
      node.setAttribute("class", className);
      for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
      return node;
    };
    const lines = shape("svg", "flock-mirror-lines", { width: "100%", height: "100%" });
    lines.append(shape("rect", "flock-mirror-edge", { width: "100%", height: "100%" }),
      shape("line", "flock-mirror-axis-x", { x1: "50%", x2: "50%", y2: "100%" }),
      shape("line", "flock-mirror-axis-y", { y1: "50%", y2: "50%", x2: "100%" }));
    return lines;
  }

  function labeled(text, control, className = "flock-mirror-field") {
    const label = element("label", className, text);
    label.append(control);
    return label;
  }

  // The selection FlockMod resolved on a surface, read before a selection
  // action uses and drops it.
  function resolvedSelection(surface) {
    const brush = surface?.brushHandler?.brushes?.selection;
    if (!brush) return null;
    const lasso = brush.getOption("selectiontype") || brush.getOption("selectionmode");
    let points = [];
    if (lasso) points = (brush.clicks || []).map(({ x, y }) => ({ x, y }));
    else if (brush.start && brush.end) {
      const { start, end } = brush;
      points = [{ x: start.x, y: start.y }, { x: end.x, y: start.y }, { x: end.x, y: end.y }, { x: start.x, y: end.y }];
    }
    if (points.length < 3 || !points.every(point => Number.isFinite(point.x) && Number.isFinite(point.y))) return null;
    const layers = brush.getOption("multilayer") ? [...(brush.getOption("allowedlayers") || [])] : [surface.currentLayer];
    return { points, layers };
  }


  function clampPercent(value) {
    value = Math.round(Number(value));
    return Number.isFinite(value) ? Math.max(-100, Math.min(100, value)) : 0;
  }

  // The area after dragging one of its handles by dx, dy, kept on the board.
  // Resizing mirrors itself: the opposite edge moves the other way, so the centre stays put.
  function resizeArea(start, handle, dx, dy, width, height) {
    const clamp = (value, low, high) => Math.min(Math.max(value, low), high);
    let { x, y, w, h } = start;
    if (handle === "move") {
      return { x: clamp(x + dx, 0, Math.max(0, width - w)), y: clamp(y + dy, 0, Math.max(0, height - h)), w, h };
    }
    // Half a side after its dragged edge moves outward, with both edges still on the board.
    const half = (centre, size, outward, limit) => {
      const most = Math.min(centre, limit - centre);
      return clamp(size / 2 + outward, Math.min(MIN_AREA / 2, most), most);
    };
    const cx = x + w / 2, cy = y + h / 2;
    if (/[ew]/.test(handle)) {
      w = 2 * half(cx, w, handle.includes("e") ? dx : -dx, width);
      x = cx - w / 2;
    }
    if (/[ns]/.test(handle)) {
      h = 2 * half(cy, h, handle.includes("s") ? dy : -dy, height);
      y = cy - h / 2;
    }
    return { x, y, w, h };
  }

  class MirrorControl {
    constructor(workspace) {
      this.workspace = workspace;
      this.item = element("li", "nav-item flock-room-entry-item");
      this.item.hidden = true;
      this.button = element("button", "btn btn-sm btn-secondary flock-mirror-entry", "Mirror");
      this.button.setAttribute("aria-controls", "flock-mirror-menu");
      this.button.setAttribute("aria-expanded", "false");
      this.button.addEventListener("click", () => this.press());
      this.item.append(this.button);
      this.menu = element("div", "flock-room-dropdown flock-mirror-menu");
      this.menu.id = "flock-mirror-menu";
      this.menu.hidden = true;
      this.menu.setAttribute("role", "dialog");
      this.menu.setAttribute("aria-label", "Mirror");

      const header = element("div", "flock-mirror-header");
      this.title = element("div", "flock-mirror-title", "Mirror");
      const close = element("button", "btn-close btn-close-white flock-mirror-close");
      close.name = "mirror-close";
      close.setAttribute("aria-label", "Close");
      close.addEventListener("click", () => {
        this.show(false);
        this.button.focus();
      });
      header.append(this.title, close);
      this.status = element("div", "flock-mirror-status");
      this.status.setAttribute("role", "status");

      this.flip = this.select("mirror-mode", [["x", "Flip X"], ["y", "Flip Y"], ["both", "Both"]],
        value => saveModSetting("mirrorMode", value));
      this.direction = labeled("Mode", this.flip, "flock-mirror-field flock-mirror-mode");


      this.advanced = element("details", "flock-mirror-advanced");
      const summary = element("summary", "", "More options");
      this.source = this.select("mirror-source", [["", "Your strokes"]], value => saveModSetting("mirrorSource", value));
      this.extent = this.select("mirror-extent", [["selection", "Selected area"], ["board", "Whole board"]],
        value => saveModSetting("mirrorExtent", value));
      this.offsetX = this.number("mirror-offset-x", "mirrorOffsetXPercent");
      this.offsetY = this.number("mirror-offset-y", "mirrorOffsetYPercent");
      const offsets = element("div", "flock-mirror-offsets");
      offsets.append(labeled("X %", this.offsetX), labeled("Y %", this.offsetY));
      const offsetLabel = element("div", "flock-mirror-field");
      offsetLabel.append(element("span", "", "Offset"), offsets);
      this.advanced.append(summary, labeled("Copy", this.source), labeled("Area", this.extent), offsetLabel);

      // New area: pick a different box for a running mirror.
      this.area = element("button", "btn btn-sm btn-secondary", "New area");
      this.area.name = "mirror-area";
      this.area.addEventListener("click", () => {
        const source = this.slot?.source || this.workspace.active;
        if (!this.fromSelection(source, { quiet: true })) this.arm(source);
      });
      this.board = element("button", "btn btn-sm btn-secondary", "Use whole board");
      this.board.name = "mirror-board";
      this.board.addEventListener("click", () => {
        saveModSetting("mirrorExtent", "board");
        if (this.slot) this.reconfigure();
        else if (!this.start(this.workspace.active)) this.render();
      });
      // Pause stops copying but keeps the guest in the room.
      this.power = element("button", "btn btn-sm btn-primary", "Pause");
      this.power.name = "mirror-power";
      this.power.addEventListener("click", () => this.setPaused(!this.slot?.paused));
      this.toggle = element("button", "btn btn-sm btn-primary", "Remove");
      this.toggle.name = "mirror-toggle";
      this.toggle.addEventListener("click", () => {
        if (this.slot) this.stop();
        else if (this.areaFor(this.workspace.active)) this.start(this.workspace.active);
        else this.fromSelection(this.workspace.active);
      });
      // Move carries the area's pixels along; Save sends them to the gallery.
      this.moveButton = element("button", "btn btn-sm btn-secondary", "Move");
      this.moveButton.name = "mirror-move";
      this.moveButton.addEventListener("click", () => this.move());
      this.saveButton = element("button", "btn btn-sm btn-secondary", "Save");
      this.saveButton.name = "mirror-save";
      this.saveButton.addEventListener("click", () => this.save());
      // Area tools in a grid, then the main actions on their own row.
      this.tools = element("div", "flock-mirror-tools");
      this.tools.append(this.area, this.board, this.moveButton, this.saveButton);
      const actions = element("div", "flock-room-dropdown-actions flock-mirror-actions");
      actions.append(this.power, this.toggle);
      this.menu.append(header, this.status, this.direction, this.tools, actions, this.advanced);
      document.body.append(this.menu);
      document.addEventListener("pointerdown", event => {
        // While waiting for you to drag a box, clicks on the board are the point.
        if (this.arming) return;
        if (!this.menu.hidden && !this.menu.contains(event.target) && !this.button.contains(event.target)) this.show(false);
      });
      const escape = event => {
        if (event.key !== "Escape" || this.menu.hidden) return;
        event.preventDefault();
        event.stopPropagation();
        this.show(false);
        this.button.focus();
      };
      this.menu.addEventListener("keydown", escape);
      this.button.addEventListener("keydown", escape);
      this.initAreaPointer();
    }

    // Pointer input on the mirrored area: dragging a handle resizes or moves
    // it, and the mirror line hides while your pen is down inside it.
    initAreaPointer() {
      const swallow = event => { event.preventDefault(); event.stopImmediatePropagation(); };
      const pointAt = (source, event) => {
        source.client.ui.updateViewLimits();
        return source.client.ui.screenToBoard(event.clientX, event.clientY);
      };
      const penInside = event => {
        const slot = this.slot;
        if (!slot?.outline || this.workspace.spaceHeld || !(event.buttons & 1)) return;
        const source = slot.source;
        if (this.workspace.active !== source || !(source.client.ui.boardContainer[0].contains(event.target) ||
            this.workspace.primary.client.drawingArea.contains(event.target))) return;
        const area = this.areaFor(source);
        if (!area) return;
        const { x, y } = pointAt(source, event);
        if (x >= area.x && y >= area.y && x <= area.x + area.w && y <= area.y + area.h) slot.outline.dataset.drawing = "";
      };
      window.addEventListener("pointerdown", event => {
        const slot = this.slot;
        const handle = event.target?.dataset?.mirrorHandle;
        if (this.workspace.spaceHeld) return;
        if (!handle || !slot?.outline?.contains(event.target)) return penInside(event);
        swallow(event);
        const area = this.areaFor(slot.source);
        if (event.button !== 0 || this.drag || !area) return;
        this.drag = { slot, handle, id: event.pointerId, from: pointAt(slot.source, event), start: { ...area }, area: { ...area } };
      }, true);
      window.addEventListener("pointermove", event => {
        const drag = this.drag;
        if (!drag) return penInside(event);
        if (event.pointerId !== drag.id) return;
        swallow(event);
        if (this.slot !== drag.slot) return;
        const point = pointAt(drag.slot.source, event);
        const board = drag.slot.source.client.room.board;
        drag.area = resizeArea(drag.start, drag.handle, point.x - drag.from.x, point.y - drag.from.y,
          board.canvasWidth, board.canvasHeight);
        this.drawOutline(drag.slot, drag.area);
      }, true);
      const release = event => {
        if (this.slot?.outline) delete this.slot.outline.dataset.drawing;
        const drag = this.drag;
        if (!drag || event.pointerId !== drag.id) return;
        swallow(event);
        this.drag = null;
        if (this.slot !== drag.slot) return;
        const changed = ["x", "y", "w", "h"].some(key => drag.area[key] !== drag.start[key]);
        if (event.type === "pointercancel" || !changed) return this.drawOutline(drag.slot, drag.start);
        drag.slot.source.mirrorArea = drag.area;
        this.reconfigure();
      };
      window.addEventListener("pointerup", release, true);
      window.addEventListener("pointercancel", release, true);
      // Compatibility events from a handle must not reach the board either.
      for (const type of ["mousedown", "touchstart", "click", "dblclick"]) {
        window.addEventListener(type, event => {
          if (event.target?.dataset?.mirrorHandle) swallow(event);
        }, { capture: true, passive: false });
      }
    }

    setPaused(paused) {
      const slot = this.slot;
      if (!slot?.connected || Boolean(slot.paused) === paused) return;
      if (paused) {
        // Lift the guest's pen and drop anything still on its way.
        this.send(slot, slot.relay.reset());
        slot.paused = true;
        slot.generation++;
      } else {
        slot.paused = false;
        this.setRelay();
        this.syncTools(slot);
      }
      this.render();
    }

    // Resize handles show only while the panel is open.
    syncHandles() {
      const outline = this.slot?.outline;
      const editing = Boolean(outline) && !this.menu.hidden && !this.wholeBoard && !this.arming;
      if (outline) outline.toggleAttribute("data-editing", editing);
      // FlockMod's floating toolbars (selection, upload) can sit over the area's handles; let presses through while resizing.
      const docs = new Set([outline?.ownerDocument, document]);
      for (const room of this.workspace.rooms || []) docs.add(room.frame?.contentDocument);
      for (const doc of docs) {
        doc?.querySelectorAll(".floatingToolbar").forEach(bar => bar.classList.toggle("flock-mirror-passthrough", editing));
      }
    }

    select(name, options, save) {
      const select = element("select", "form-select form-select-sm");
      select.name = name;
      for (const [value, text] of options) {
        const option = element("option", "", text);
        option.value = value;
        select.append(option);
      }
      select.addEventListener("change", () => {
        save(select.value);
        this.reconfigure();
      });
      return select;
    }

    number(name, key) {
      const input = element("input", "form-control form-control-sm");
      input.type = "number";
      input.step = "1";
      input.min = "-100";
      input.max = "100";
      input.name = name;
      input.addEventListener("change", () => {
        const value = clampPercent(Number(input.value));
        input.value = String(value);
        saveModSetting(key, value);
        this.reconfigure();
      });
      return input;
    }

    get mode() {
      const mode = window.modSettings?.mirrorMode;
      return mode === "x" || mode === "both" ? mode : "y";
    }

    get sourceUser() {
      const name = window.modSettings?.mirrorSource;
      return typeof name === "string" ? name : "";
    }

    get wholeBoard() {
      return window.modSettings?.mirrorExtent === "board";
    }


    // Signed percentages of the mirrored area's width and height.
    get offsetPercent() {
      const value = key => clampPercent(window.modSettings?.[key]);
      return { x: value("mirrorOffsetXPercent"), y: value("mirrorOffsetYPercent") };
    }

    offsetFor(area) {
      const { x, y } = this.offsetPercent;
      return { x: Math.round(x / 100 * area.w), y: Math.round(y / 100 * area.h) };
    }

    areaFor(source) {
      if (!source?.connected) return null;
      if (!this.wholeBoard) return source.mirrorArea || null;
      const board = source.client.room.board;
      return { x: 0, y: 0, w: board.canvasWidth, h: board.canvasHeight };
    }

    sourceSurface(slot) {
      const room = slot.source.client.room;
      const name = this.sourceUser;
      return name ? room.users?.[name]?.surface || null : room.myself?.surface || null;
    }

    show(open) {
      this.menu.hidden = !open;
      this.button.setAttribute("aria-expanded", String(open));
      if (open) this.render();
      else {
        this.hint = "";
        this.disarm(true);
      }
      this.syncHandles();
    }

    // The topbar button. With Mirror off it opens the panel ready to go: a
    // selection you already have starts it, otherwise the Selection tool is
    // picked so you can drag the area.
    press() {
      if (!this.menu.hidden) {
        this.show(false);
        return;
      }
      const active = this.workspace.active;
      this.show(true);
      if (this.slot || !active?.connected) return;
      this.failure = "";
      if (!this.wholeBoard && this.fromSelection(active, { quiet: true })) return;
      // A hint (such as the room limit) says why it can't start; keep it.
      if (!this.wholeBoard && !this.hint) this.arm(active);
      this.render();
    }

    // Picks up the area's pixels with the room's own selection Move. When you
    // confirm, the area follows to where they landed (see noteMove).
    move() {
      const source = this.slot?.source || this.workspace.active;
      const area = this.areaFor(source);
      if (!source?.connected || !area || this.wholeBoard || this.moving) return;
      const [x, y] = [Math.round(area.x), Math.round(area.y)];
      const rect = { x, y, w: Math.round(area.x + area.w) - x, h: Math.round(area.y + area.h) - y };
      this.moving = { source, rect, images: new window.FlockMirrorImages.SelectionTransfer() };
      if (!source.client.moveAreaSelection(rect)) {
        this.moving = null;
        this.showHint("Couldn’t pick up the area. Finish any open image move and try again.");
        return;
      }
      this.show(false);
    }

    // The room's selection transfer for a move you confirmed. A same-size
    // upload is the area moving: the area follows it, and the mirror must not
    // copy those pixels, which already carry both halves.
    noteMove(source, packet) {
      const moving = this.moving;
      if (!moving || moving.source !== source || packet?.command !== "IMG") return;
      const transfer = moving.images.accept(packet);
      if (!transfer) return;
      setTimeout(() => { if (this.moving === moving) this.moving = null; }, 0);
      const { rect } = moving;
      const layer = transfer.layers[0];
      if (!layer || !transfer.layers.every(item => !item.rotation &&
          Math.abs(item.width - rect.w) < 1.5 && Math.abs(item.height - rect.h) < 1.5)) return;
      moving.matched = true;
      const board = source.client.room.board;
      source.mirrorArea = resizeArea(rect, "move", layer.x - rect.x, layer.y - rect.y, board.canvasWidth, board.canvasHeight);
      this.reconfigure();
    }

    // Cancel or Delete in the move toolbar ends the wait.
    endMove(source) {
      if (this.moving?.source === source) this.moving = null;
    }

    save() {
      const source = this.slot?.source || this.workspace.active;
      const area = this.areaFor(source);
      if (!source?.connected || !area) return;
      if (!source.client.saveRegion(area)) this.showHint("Couldn’t open the save dialog for this area.");
      else this.show(false);
    }

    // Waits for you to finish a selection in the source room, then uses it.
    arm(source) {
      if (!source?.connected || (this.slot && this.slot.source !== source)) return;
      this.disarm(false);
      const { ui, room, $ } = source.client;
      const surface = room.myself?.surface;
      if (!surface) return;
      const previous = surface.getCurrentBrush();
      const arming = this.arming = { source, surface, $, previous: previous === "selection" ? null : previous };
      $(surface).on("penUp.flockMirrorArm", () => queueMicrotask(() => {
        if (this.arming !== arming || !ui.selectionToolbar?.visible()) return;
        this.fromSelection(source, { quiet: true });
      }));
      $(surface).on("brushChanged.flockMirrorArm", () => {
        // Picking another tool yourself cancels the wait.
        if (this.arming === arming && surface.getCurrentBrush() !== "selection") this.disarm(false);
      });
      if (previous !== "selection") ui.sidebar?.toolbar?.select("selection");
      // The area is a rectangle, so drag one rather than a lasso.
      if (surface.getCurrentBrush() === "selection") {
        surface.setBrushOption("selectionmode", false);
        surface.setBrushOption("selectiontype", false);
      }
      this.hint = "";
      this.show(true);
    }

    // Stops waiting for a selection. restore puts back the tool you had.
    disarm(restore) {
      const arming = this.arming;
      if (!arming) return;
      this.arming = null;
      arming.$(arming.surface).off(".flockMirrorArm");
      if (restore && arming.previous && arming.source.connected && arming.surface.getCurrentBrush() === "selection") {
        arming.source.client.ui.sidebar?.toolbar?.select(arming.previous);
      }
      if (!this.menu.hidden) this.render();
    }

    renderSources() {
      const room = (this.slot?.source || this.workspace.active)?.client.room;
      const exclude = new Set([room?.myself?.username, this.slot?.name].filter(Boolean));
      const names = Object.keys(room?.users || {}).filter(name => !exclude.has(name)).sort((a, b) => a.localeCompare(b));
      const wanted = this.sourceUser;
      if (wanted && !names.includes(wanted)) names.push(wanted);
      const options = [["", "Your strokes"], ...names.map(name => [name, room?.users?.[name] ? name : `${name} (not here)`])];
      const current = [...this.source.options].map(option => [option.value, option.textContent]);
      if (JSON.stringify(current) !== JSON.stringify(options)) {
        this.source.replaceChildren(...options.map(([value, text]) => {
          const option = element("option", "", text);
          option.value = value;
          return option;
        }));
      }
      this.source.value = wanted;
    }

    render() {
      const active = this.workspace.active;
      const slot = this.slot;
      this.item.hidden = !active;
      if (!active) this.show(false);
      if (this.arming && (this.arming.source !== active || !active.connected)) this.disarm(false);
      this.flip.value = this.mode;
      this.extent.value = this.wholeBoard ? "board" : "selection";
      const { x, y } = this.offsetPercent;
      if (document.activeElement !== this.offsetX) this.offsetX.value = String(x);
      if (document.activeElement !== this.offsetY) this.offsetY.value = String(y);
      this.renderSources();
      const paused = Boolean(slot?.connected && slot.paused);
      const state = paused ? "paused" : slot?.connected ? "on" : slot ? "joining" : this.failure ? "failed" : "off";
      this.button.textContent = { paused: "Mirror paused", on: "Mirror on", joining: "Mirror joining…",
        failed: "Mirror failed", off: "Mirror" }[state];
      this.button.dataset.state = state;
      // While the guest joins, the button, the panel and the area outline
      // all show it loading. The outline glows once when it's ready.
      const joining = Boolean(slot && !slot.connected);
      this.button.classList.toggle("flock-room-loading", joining);
      this.status.classList.toggle("flock-room-loading", joining && !this.hint);
      if (slot?.outline) slot.outline.dataset.state = state;
      const armed = Boolean(this.arming && !this.hint);
      const ready = !slot && Boolean(this.areaFor(active));
      const lastArea = ready && !this.wholeBoard;
      this.menu.dataset.state = slot ? state : armed ? "armed" : "off";
      this.power.hidden = !slot?.connected;
      this.power.textContent = paused ? "Resume" : "Pause";
      this.toggle.textContent = slot ? "Remove" : lastArea ? "Use last area" : "Start";
      this.toggle.hidden = !slot && !ready;
      this.toggle.classList.toggle("btn-primary", !slot);
      this.toggle.classList.toggle("btn-secondary", Boolean(slot));
      this.syncHandles();
      this.area.textContent = slot ? "New area" : "Select area";
      this.area.hidden = armed || (!slot && ready && this.wholeBoard);
      this.area.disabled = Boolean(slot && slot.source !== active);
      const hasArea = Boolean(this.areaFor(slot?.source || active)) && !this.wholeBoard;
      this.moveButton.hidden = !hasArea;
      this.moveButton.disabled = Boolean(slot && slot.source !== active) || Boolean(this.moving);
      this.saveButton.hidden = !this.areaFor(slot?.source || active);
      this.saveButton.disabled = Boolean(slot && slot.source !== active);
      this.board.hidden = Boolean(slot) || this.wholeBoard;
      this.tools.hidden = [...this.tools.children].every(button => button.hidden);
      const copying = this.sourceUser ? `, copying ${this.sourceUser}` : "";
      const queued = "";
      const notice = this.notice && Date.now() - this.notice.time < 30000 ? ` ${this.notice.text}` : "";
      this.status.textContent = this.hint
        || (slot && armed ? "Drag a box on the board to select the new area." : "")
        || (paused ? `Paused. ${slot.name} is still in #${slot.source.name}.` : "")
        || (slot ? (slot.connected ? `Mirroring as ${slot.name} in #${slot.source.name}${copying}.${queued}${notice}` : `Joining #${slot.source.name}…${notice}`) : "")
        || this.failure
        || (armed ? "Drag a box on the board to select the area. Mirror starts when you let go." : "")
        || (this.wholeBoard && ready ? `Mirrors across the whole board in #${active.name}.` : "")
        || "Select an area to use Mirror.";
      if (!this.menu.hidden) {
        const bounds = this.button.getBoundingClientRect();
        const width = this.menu.offsetWidth;
        this.menu.style.left = Math.max(4, Math.min(bounds.left, innerWidth - width - 4)) + "px";
        this.menu.style.top = bounds.bottom + "px";
      }
    }

    showHint(message) {
      this.hint = message;
      this.show(true);
    }

    fromSelection(source, { quiet = false } = {}) {
      if (!source?.connected) return false;
      if (this.slot && this.slot.source !== source) {
        this.showHint(`Turn off Mirror in #${this.slot.source.name} to use it here.`);
        return false;
      }
      const rect = source.client.mirrorSelection();
      if (!rect) {
        if (!quiet) this.showHint("Select an area to use Mirror.");
        return false;
      }
      const previous = source.mirrorArea;
      const wholeBoard = this.wholeBoard;
      source.mirrorArea = rect;
      // Setting an area from a selection means using that area.
      if (wholeBoard) saveModSetting("mirrorExtent", "selection");
      if (this.slot) {
        this.hint = "";
        this.reconfigure();
      } else if (!this.start(source)) {
        source.mirrorArea = previous;
        if (wholeBoard) saveModSetting("mirrorExtent", "board");
        return false;
      }
      source.client.clearMirrorSelection();
      // Back to the tool you were using, ready to draw.
      this.disarm(true);
      if (this.slot?.connected) this.show(false);
      return true;
    }

    start(source) {
      if (this.slot || !this.areaFor(source)) return false;
      if (this.workspace.atRoomLimit(Number(Boolean(this.workspace.picker?.joining)))) {
        this.showHint(`Close a room to use Mirror. The connection limit is ${this.workspace.roomLimit}.`);
        return false;
      }
      this.hint = "";
      this.failure = "";
      this.disarm(true);
      // The connection already waiting for Add room joins straight away.
      const warm = this.workspace.takeWarm();
      if (warm) {
        const frame = warm.frame;
        frame.setAttribute(FRAME_ATTRIBUTE, "mirror");
        frame.setAttribute("aria-hidden", "true");
        frame.tabIndex = -1;
        frame.title = "Mirror connection";
        const slot = this.slot = { kind: "mirror", frame, source, connected: false, generation: 0, reused: true };
        this.setRelay();
        slot.timer = setTimeout(() => this.fail(slot, "Joining timed out."), 20000);
        const { ui, room, socket, connection, $ } = warm.client;
        this.setupGuest(slot, frame.contentWindow, ui, room, socket, connection, $);
        this.workspace.ensureWarm();
        this.workspace.render();
        this.joinGuest(slot, ui, source.name, source.password || "");
        return true;
      }
      const frame = element("iframe", "flock-mirror-frame");
      frame.setAttribute(FRAME_ATTRIBUTE, "mirror");
      frame.setAttribute("aria-hidden", "true");
      frame.tabIndex = -1;
      frame.hidden = true;
      frame.title = "Mirror connection";
      frame.src = "/draw/?flockMirror=1";
      const slot = this.slot = { kind: "mirror", frame, source, connected: false, generation: 0 };
      if (this.workspace.atRoomLimit()) this.workspace.removeWarm();
      this.setRelay();
      slot.timer = setTimeout(() => this.fail(slot, "Joining timed out."), 20000);
      document.body.append(frame);
      this.workspace.render();
      return true;
    }

    // Settings changed: drop anything in flight and copy afresh.
    reconfigure() {
      if (this.slot) {
        if (this.areaFor(this.slot.source)) {
          this.setRelay();
          if (this.slot.connected) this.syncTools(this.slot);
        } else this.stop();
      }
      this.render();
    }

    setRelay() {
      const slot = this.slot;
      const area = this.areaFor(slot.source);
      if (slot.relay) this.send(slot, slot.relay.reset());
      slot.generation++;
      slot.images = new window.FlockMirrorImages.SelectionTransfer();
      slot.relay = new window.FlockMirrorStrokes.StrokeRelay(area, this.mode, this.offsetFor(area),
        { wholeBoard: this.wholeBoard, ownStrokes: !this.sourceUser });
      const relay = slot.relay;
      slot.images.onStart = timestamp => relay.claimEdit(timestamp);
      this.drawOutline(slot, area);
    }


    toolPackets(surface) {
      const brush = surface.getCurrentBrush();
      return [
        { command: "BC", action: "Bch", brush },
        { command: "BC", action: "Cch", color: surface.drawColor },
        { command: "BC", action: "La", layer: surface.currentLayer },
        ...this.brushOptions(surface, brush)
      ];
    }

    drawOutline(slot, { x, y, w, h }) {
      if (!slot.outline) {
        slot.outline = element("div", "flock-mirror-outline");
        slot.outline.setAttribute("aria-hidden", "true");
        const label = element("span", "flock-mirror-joining flock-room-loading", "Mirror joining…");
        slot.outline.append(outlineLines(), label);
        for (const name of ["move", "n", "ne", "e", "se", "s", "sw", "w", "nw"]) {
          const handle = element("div", "flock-mirror-handle");
          handle.dataset.mirrorHandle = name;
          slot.outline.append(handle);
        }
        // Lines and handles keep their on-screen size at any zoom.
        const board = slot.source.client.room.board;
        const { $ } = slot.source.client;
        const outline = slot.outline;
        const size = () => outline.style.setProperty("--flock-px", 1 / (board.scale || 1) + "px");
        size();
        $(board).on("scaleChanged.flockMirrorOutline", size);
        slot.unsize = () => $(board).off(".flockMirrorOutline");
        slot.outline.dataset.state = slot.connected ? "on" : "joining";
        // The outline sits on the zoomed board; keep the label readable at
        // any zoom. The marching-dash animation re-checks the zoom each loop.
        const unzoom = () => {
          const outline = slot.outline;
          if (!outline || outline.dataset.state !== "joining" || !outline.offsetWidth) return;
          const zoom = outline.getBoundingClientRect().width / outline.offsetWidth;
          if (zoom > 0) label.style.transform = `scale(${1 / zoom})`;
        };
        slot.outline.addEventListener("animationiteration", unzoom);
        requestAnimationFrame(unzoom);
        slot.source.client.room.board.cursorContainer[0].append(slot.outline);
      }
      slot.outline.dataset.mode = this.mode;
      Object.assign(slot.outline.style, { left: x + "px", top: y + "px", width: w + "px", height: h + "px" });
      this.syncHandles();
      // The mirror line sits where a point maps onto itself: half the offset
      // away from the area's centre.
      const offset = slot.relay?.offset || { x: 0, y: 0 };
      slot.outline.style.setProperty("--flock-axis-dx", offset.x / 2 + "px");
      slot.outline.style.setProperty("--flock-axis-dy", offset.y / 2 + "px");
    }

    attach(child, ui, room, socket, connection, $) {
      const slot = this.slot;
      if (!slot || slot.frame.contentWindow !== child) {
        stopClient({ ui, socket });
        return;
      }
      this.setupGuest(slot, child, ui, room, socket, connection, $);
    }

    // A full client taken over as the guest: it never syncs the board, nobody
    // syncs from it, and it runs none of the mod's room features.
    quietGuest(child, ui) {
      child.flockMirrorGuest = true;
      ui.hasBoard = () => false;
      const declareSyncState = ui.declareSyncState?.bind(ui);
      if (declareSyncState) ui.declareSyncState = () => declareSyncState(false);
      ui.setBoardAuthoritative = function () {
        this.boardRoom = null;
        this.declareSyncState?.(false);
      };
      const skipSync = function (order) {
        this.firstSyncOrder = Array.isArray(order) ? order : [];
        this.firstSyncEnabled = false;
        this.firstSyncUser = null;
        if (child.room) child.room.loading = false;
        try { this.showScreen(); } catch {}
      };
      ui.recommendedSyncDefault = ui.recommendedSyncModified = ui.recommendedSync = skipSync;
      ui.syncBoard = () => {};
    }

    setupGuest(slot, child, ui, room, socket, connection, $) {
      if (slot.reused) this.quietGuest(child, ui);
      slot.client = { ui, socket, window: child };
      socket.canReconnect = false;
      ui.warnExit = false;
      if (ui.soundSystem) ui.soundSystem.play = () => {};
      // The chat-only surface has no drawing state to advertise to other users.
      ui.syncBrushes = () => {};
      // The mirror joins as a second session of your own account, so it has
      // your rank and every tool you have in this room. A guest is often not
      // allowed the custom brush in a public room, and the server then leaves
      // it on the pen. Signed out, or once the server has shown it won't take
      // the account twice in a room, the mirror joins as a guest.
      const own = slot.source.client.ui.account;
      const asGuest = () => {
        slot.signedIn = false;
        ui.account.setGuest(".", false);
      };
      if (own?.token && !this.guestOnly) {
        slot.signedIn = true;
        ui.account.token = own.token;
        ui.account.uid = own.uid;
        ui.account.remembered = false;
        ui.account.confirmed = true;
        ui.account.change(own.username, own.rank);
      } else asGuest();
      connection.actionTarget = "JOINROOM";
      const login = ui.loginDialog;
      const doLogin = login.doLogin.bind(login);
      login.content.find("#loginRoom").val(slot.source.name);
      login.doLogin = () => {
        // The session didn't resume: don't enter as a guest under your name.
        if (slot.signedIn && !ui.account.token) asGuest();
        return doLogin(slot.source.password || "");
      };
      // Falls back to a guest for good, and joins again as one.
      const retryAsGuest = () => {
        this.guestOnly = true;
        const source = slot.source;
        this.stop("", false);
        this.start(source);
        this.render();
      };
      const lobby = socket.commandRegistry.commands.LOBBY;
      const cantEnter = lobby.handleCantEnter.bind(lobby);
      lobby.handleCantEnter = event => {
        if (event.code === "REDIRECT") return cantEnter(event);
        // A refusal Mirror doesn't know is taken as "not twice in one room".
        // A known one (banned, full, password) is never retried as a guest.
        if (slot.signedIn && this.slot === slot && !(event.code in mirrorJoinErrors)) return retryAsGuest();
        this.fail(slot, mirrorJoinErrors[event.code] || "The server refused the join.");
      };
      // If the second session pushes your own out of the room, stop at once
      // and don't try the account again: each would keep dropping the other.
      const sourceClient = slot.source.client;
      slot.unwatchSource = () => sourceClient.$(sourceClient.socket).off(".flockMirrorDupe");
      const pushedOut = () => {
        slot.unwatchSource();
        // Only a drop just after the second session entered counts; any
        // other drop is the network, or something else entirely.
        if (this.slot !== slot || !slot.signedIn || !slot.signedInAt || Date.now() - slot.signedInAt > 5000) return;
        this.guestOnly = true;
        this.stop(`Couldn’t mirror in #${slot.source.name} with your account, so Mirror will join as a guest from now on.`);
      };
      if (slot.signedIn) sourceClient.$(sourceClient.socket).off(".flockMirrorDupe").on("socketDisconnected.flockMirrorDupe", pushedOut);
      const failed = socket.commandRegistry.commands.FAIL;
      failed.execute = event => this.dropped(slot, mirrorJoinErrors[event.reason] || "The server refused the connection.", event.reason);
      $(socket).on("socketDisconnected.flockMirror", event => {
        if (!event.intentional) this.dropped(slot, "The connection closed.");
      });
      $(room).on("youLeft.flockMirror", () => this.fail(slot, "The mirror left the room."));
      $(room).on("roomConnected.flockMirror", () => queueMicrotask(() => {
        if (this.slot !== slot) return;
        if (room.name !== slot.source.name) return this.fail(slot, "The mirror joined a different room.");
        // Two sessions under one name would share one pen on every board.
        if (slot.signedIn && room.myself.username === slot.source.client.room.myself?.username) return retryAsGuest();
        if (slot.signedIn) slot.signedInAt = Date.now();
        if (room.can("draw") === false || room.myself.muted) return this.fail(slot, slot.signedIn ? "The mirror can’t draw in this room." : "Guests can’t draw in this room.");
        clearTimeout(slot.timer);
        ui.warnExit = false;
        slot.connected = true;
        slot.name = room.myself.username;
        this.syncTools(slot);
        this.render();
        this.notifyGuest(slot.source);
      }));
    }

    // The background lobby client taken over as the mirror: it is connected
    // but signed out, so a signed-in mirror resumes your session first.
    joinGuest(slot, ui, name, password) {
      const login = ui.loginDialog;
      if (!slot.signedIn) return login.forceJoin(name, password);
      let done = false;
      const join = () => {
        if (done) return;
        done = true;
        if (ui.afterResume === join) ui.afterResume = null;
        if (this.slot === slot) login.forceJoin(name, password);
      };
      ui.afterResume = join;
      setTimeout(join, 3000);
      login.resume();
    }

    brushOptions(surface, brush) {
      const options = surface.brushHandler.brushes[brush]?.getOptions() || {};
      const packets = [];
      for (const [option, value] of Object.entries(options)) {
        packets.push({ command: "BC", action: "Bop", option, value });
      }
      return packets;
    }

    syncTools(slot) {
      const surface = this.sourceSurface(slot);
      if (!surface || slot.paused) return;
      const packets = this.toolPackets(surface);
      if (slot.syncedGeneration !== slot.generation) {
        for (const code of surface.modifiersDown || []) packets.push({ command: "BC", action: "Mfd", code });
        slot.syncedGeneration = slot.generation;
      }
      this.send(slot, packets.flatMap(packet => slot.relay.relay(packet)));
    }

    live(source) {
      const slot = this.slot;
      return slot?.source === source && slot.connected && !slot.paused && source.connected && slot.client.socket.connected ? slot : null;
    }

    relay(slot, packets, surface, resolved = null) {
      this.send(slot, this.translate(slot, packets, surface, resolved));
    }

    translate(slot, packets, surface, resolved = null, relay = slot.relay) {
      return packets.flatMap(packet => {
        if (packet?.command === "IMG") {
          this.image(slot, packet);
          return [];
        }
        const relayed = relay.relay(packet, packet?.action === "Brp" ? resolved : null);
        if (surface && packet?.command === "BC" && packet.action === "Bch") {
          for (const option of this.brushOptions(surface, packet.brush)) relayed.push(...relay.relay(option));
        }
        return relayed;
      });
    }

    // Your own BC packets in `payload`, translated for the guest.
    own(source, payload) {
      const slot = this.live(source);
      if (!slot || this.sourceUser || !source.client.socket.connected || !source.client.socket.negotiated) return null;
      const packets = typeof payload === "string" ? payload.split("\t").flatMap(part => {
        if (!part.startsWith('{"command":"BC"')) return [];
        try { return [JSON.parse(part)]; } catch { return []; }
      }) : payload ? [payload] : [];
      if (!packets.length) return null;
      const selection = source.lastSelection;
      const resolved = selection && Date.now() - selection.time < 1000 ? selection : null;
      if (packets.some(packet => packet?.action === "Brp")) source.lastSelection = null;
      const surface = source.client.room.myself?.surface;
      const relay = slot.relay;
      return { slot, packets: this.translate(slot, packets, surface, resolved, relay) };
    }

    // Your own strokes are copied the moment FlockMod queues them, so the
    // guest draws them live even while Step Back holds them back from the
    // server. Step Back's commit replays the same strokes later; those were
    // already copied and are skipped. An undone stroke stays on the guest.
    queued(source, data, sourceId) {
      if (typeof sourceId === "string" && sourceId.startsWith("showStrokeToOthers-")) return;
      const own = this.own(source, data);
      if (!own) return;
      (own.slot.queue ||= []).push(...own.packets);
    }

    // Sends what was queued, on your own frame tick.
    flush(source) {
      const slot = this.live(source);
      if (slot?.queue?.length) this.send(slot, []);
    }

    // Your own BC sent straight to the server, outside FlockMod's frame
    // buffer. Everything from the frame buffer was copied when it was queued.
    outgoing(source, payload) {
      this.noteMove(source, payload);
      if (source.ownFrame) return;
      const own = this.own(source, payload);
      if (own) this.send(own.slot, own.packets);
    }

    // A chosen user's strokes, in the order FlockMod applies them.
    incoming(source, user, packet) {
      const slot = this.live(source);
      if (!slot) return;
      if (user?.username === slot.name) return;
      if (!this.sourceUser || user?.username !== this.sourceUser) return;
      const resolved = packet.action === "Brp" && (packet.brush ?? user.surface.getCurrentBrush()) === "selection"
        ? resolvedSelection(user.surface) : null;
      this.relay(slot, [packet], user.surface, resolved);
    }

    incomingImage(source, packet) {
      const slot = this.live(source);
      if (slot && this.sourceUser && packet.from === this.sourceUser) this.image(slot, packet);
    }

    // Your own Cancel or Delete on a moved selection.
    uploaderAction(source, option) {
      const slot = this.live(source);
      if (!slot || this.sourceUser || !slot.relay.pendingEdit) return;
      if (option === "cancel") slot.relay.pendingEdit.canceled = true;
      else if (option === "delete") this.send(slot, slot.relay.takeDeletedMove());
    }

    image(slot, packet) {
      if (this.moving?.matched && this.moving.source === slot.source) return;
      const transfer = slot.images.accept(packet);
      if (!transfer) return;
      // Your own Cancel is reported just after its pixels go back, so a
      // finished upload of yours waits a tick for it before taking the edit.
      if (slot.relay.ownStrokes) setTimeout(() => this.placeImage(slot, transfer), 0);
      else this.placeImage(slot, transfer);
    }

    placeImage(slot, transfer) {
      if (this.slot !== slot || !slot.connected || slot.paused) return;
      const { relay, generation } = slot;
      const edit = relay.takeEdit(transfer);
      if (edit.canceled) return;
      const current = () => this.slot === slot && slot.generation === generation && slot.connected;
      const bounds = window.FlockMirrorStrokes.inputBounds(relay.area, relay.mode, relay.offset);
      Promise.all(transfer.layers.map(layer =>
        window.FlockMirrorImages.reflect(layer, relay.area, relay.mode, relay.offset, bounds)
      )).then(images => {
        if (!current()) return;
        images = images.filter(Boolean);
        if (!images.length) return this.send(slot, edit.clear());
        slot.client.window.FlockMirrorImages.send(images, () => {
          if (current()) this.send(slot, edit.clear());
        }, current);
      }).catch(error => console.error("Mirror image failed:", error));
    }

    send(slot, packets) {
      if (slot.queue?.length) packets = [...slot.queue.splice(0), ...packets];
      if (slot.connected && packets.length && slot.client.socket.connected && slot.client.socket.negotiated) {
        // Other boards draw a stroke in progress on the guest's slate, which
        // FlockMod only shows while the guest's pen is shown. So the guest's
        // pen is shown from pen down to pen up, and hidden otherwise, so its
        // cursor doesn't sit on the board following your tool changes.
        const shown = [];
        for (const packet of packets) {
          const action = packet?.command === "BC" ? packet.action : null;
          if (action === "Psh" || action === "Phi") continue;
          if (action === "Pd" && !slot.penShown) {
            shown.push({ command: "BC", action: "Psh" });
            slot.penShown = true;
          }
          shown.push(packet);
          if ((action === "Pu" || action === "Pcl") && slot.penShown) {
            shown.push({ command: "BC", action: "Phi" });
            slot.penShown = false;
          }
        }
        packets = shown;
        slot.lastSend = Date.now();
        slot.client.socket.send(packets.map(packet => JSON.stringify(packet)).join("\t"));
        slot.client.socket.execFrame();
      }
    }

    // Lets the source room's user list mark or unmark the guest.
    notifyGuest(source) {
      if (!source) return;
      const target = source.frame ? source.frame.contentWindow : window;
      try { target?.dispatchEvent(new CustomEvent("flockmirrorguest")); } catch {}
    }

    fail(slot, reason) {
      if (this.slot === slot) this.stop(`Couldn’t mirror in #${slot.source.name}. ${reason}`);
    }

    dropped(slot, reason) {
      this.fail(slot, reason);
    }

    stop(failure = "", renderWorkspace = true) {
      const slot = this.slot;
      if (!slot) return;
      this.slot = null;
      slot.unwatchSource?.();
      this.hint = "";
      this.failure = failure;
      this.disarm(true);
      clearTimeout(slot.timer);
      this.send(slot, slot.relay.reset());
      slot.generation++;
      this.notifyGuest(slot.source);
      slot.unsize?.();
      slot.outline?.remove();
      this.drag = null;
      if (slot.client) stopClient(slot.client);
      slot.frame.remove();
      if (renderWorkspace) {
        this.workspace.render();
        this.workspace.ensureWarm();
      }
    }
  }

  function placeBoard(occupied, width, height, viewportWidth, viewportHeight, scale) {
    if (!occupied.length) return { x: 25, y: 45 };

    const gap = 20 * scale;
    const titleHeight = BOARD_TITLE_HEIGHT * scale;
    const left = Math.min(...occupied.map(rect => rect.left));
    const top = Math.min(...occupied.map(rect => rect.top));
    const right = Math.max(...occupied.map(rect => rect.right));
    const bottom = Math.max(...occupied.map(rect => rect.bottom));
    const xs = occupied.flatMap(rect => [rect.left, rect.right - width, rect.right + gap, rect.left - width - gap]);
    const ys = occupied.flatMap(rect => [rect.top, rect.bottom - height, rect.bottom + gap, rect.top - height - gap]);
    let best;
    for (const y of ys) {
      for (const x of xs) {
        if (occupied.some(rect => x < rect.right + gap && x + width > rect.left - gap &&
            y < rect.bottom + gap && y + height > rect.top - gap)) continue;
        const packedWidth = Math.max(right, x + width) - Math.min(left, x);
        const packedHeight = Math.max(bottom, y + height) - Math.min(top, y);
        const fit = Math.min(viewportWidth / packedWidth, viewportHeight / packedHeight);
        const area = packedWidth * packedHeight;
        if (!best || fit > best.fit || (fit === best.fit && area < best.area)) {
          best = { x, y, fit, area };
        }
      }
    }
    return { x: best.x, y: best.y + titleHeight };
  }

  // Each room shares the viewport, while its frame exposes only the parts in use.
  function clip(rects, holes = false) {
    const path = rects.map(({ left, top, right, bottom }) =>
      `M ${left} ${top} H ${right} V ${bottom} H ${left} Z`).join(" ");
    return `path(${holes ? "evenodd, " : ""}"${path}")`;
  }

  function subtract(rect, covers) {
    let pieces = [rect];
    for (const cover of covers) {
      pieces = pieces.flatMap(piece => {
        const left = Math.max(piece.left, cover.left);
        const top = Math.max(piece.top, cover.top);
        const right = Math.min(piece.right, cover.right);
        const bottom = Math.min(piece.bottom, cover.bottom);
        if (left >= right || top >= bottom) return [piece];
        return [
          { left: piece.left, top: piece.top, right: piece.right, bottom: top },
          { left: piece.left, top: bottom, right: piece.right, bottom: piece.bottom },
          { left: piece.left, top, right: left, bottom },
          { left: right, top, right: piece.right, bottom }
        ].filter(r => r.right > r.left && r.bottom > r.top);
      });
    }
    return pieces;
  }

  class Workspace {
    constructor() {
      this.roomLimit = ROOM_LIMIT;
      this.rooms = [];
      this.active = null;
      this.picker = null;
      this.warm = null;
      this.nextId = 0;
      this.root = element("div", "flock-room-workspace");
      this.root.hidden = true;
      this.status = element("span", "flock-room-status");
      this.status.setAttribute("role", "status");
      this.dropdown = element("div", "flock-room-dropdown");
      this.dropdown.hidden = true;
      this.dropdown.setAttribute("role", "dialog");
      this.dropdown.setAttribute("aria-label", "Add room");
      this.roomInput = element("input", "form-control flock-room-input");
      this.roomInput.name = "room";
      this.roomInput.placeholder = "Room name";
      this.roomInput.setAttribute("aria-label", "Room name");
      this.roomPassword = element("input", "form-control flock-room-password");
      this.roomPassword.type = "password";
      this.roomPassword.placeholder = "Room password";
      this.roomPassword.setAttribute("aria-label", "Room password");
      this.roomPassword.hidden = true;
      this.roomChoices = element("div", "flock-room-choices");
      this.preview = element("div", "flock-room-preview");
      this.preview.hidden = true;
      this.previewName = element("div", "flock-room-preview-name");
      this.previewImages = element("div", "flock-room-preview-images");
      this.previewStatus = element("div", "flock-room-preview-status");
      this.previewStatus.setAttribute("role", "status");
      this.preview.append(this.previewName, this.previewImages, this.previewStatus);
      this.joinButton = element("button", "btn btn-sm btn-primary", "Join room");
      this.joinButton.name = "join";
      this.joinButton.disabled = true;
      this.joinButton.addEventListener("click", () => this.joinPickerRoom());
      this.roomInput.addEventListener("keydown", event => {
        if (event.key === "Enter") { event.preventDefault(); this.joinPickerRoom(); }
      });
      const closeDropdown = element("button", "btn btn-sm btn-secondary", "Cancel");
      closeDropdown.name = "cancel";
      closeDropdown.addEventListener("click", () => this.close(this.picker));
      const actions = element("div", "flock-room-dropdown-actions");
      actions.append(this.joinButton, closeDropdown);
      this.dropdown.append(this.roomInput, this.roomPassword, this.roomChoices, this.preview, this.status, actions);
      this.boards = element("div", "flock-room-boards");
      this.root.append(this.dropdown);
      document.body.append(this.root);
      this.mirror = new MirrorControl(this);
      window.addEventListener("resize", () => {
        this.scheduleLayout();
        requestAnimationFrame(() => this.mountedSidebar?.client.ui.sidebar?.adaptToolbar());
      });
      document.addEventListener("wheel", event => {
        const client = this.active?.client;
        if (!this.multi || !client || !this.primary.client.drawingArea.contains(event.target) || client.hasOverlay()) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        const tool = client.room.myself?.surface?.getCurrentBrush();
        // Space is handled here, so rooms never see it; it zooms like their own Space-for-drag does.
        if (this.spaceHeld || tool === "drag" || tool === "rotate") {
          client.ui.zoomToScreenPoint(event.clientX, event.clientY, event.deltaY < 0 ? "zoomIn" : "zoomOut");
        } else if (client.ui.onWheelMove) {
          // Run the active room's own handler so the scroll preference (default, cap, faster) applies to its brush.
          client.ui.holdingSHIFT = event.shiftKey;
          client.ui.onWheelMove.call(client.ui, { preventDefault() {}, originalEvent: event });
        }
      }, { capture: true, passive: false });
      this.initSpacePan();
      // Re-sort an open Add room list when the bridge connects, drops or sends new room data.
      window.addEventListener("flockbridge", () => {
        if (this.picker?.roomChoices && !this.dropdown.hidden) this.showRoomChoices(this.picker, this.picker.roomChoices, true);
      });
      // Before any room sees the press, so a board gets it with chat already let go.
      window.addEventListener("pointerdown", event => {
        for (const slot of new Set([this.primary, ...this.rooms])) {
          slot?.client?.ui.dialogHandler.chatPointerDown?.(event.target);
        }
      }, true);
      // Adopted menus still have their native dismissal listeners inside their room frames.
      document.addEventListener("pointerdown", event => {
        for (const slot of this.rooms) {
          const menu = slot.frame && slot.client.ui.contextMenu;
          if (menu?.isOpen() && !menu.menu[0].contains(event.target)) menu.hide();
        }
      }, true);
      // Esc closes the open chat of whichever room owns it, when nothing else is in the way.
      // The chat box's own Esc is handled by FlockMod's ChatDialog.
      document.addEventListener("keydown", event => {
        if (event.key !== "Escape" || !this.multi) return;
        if (event.target?.closest?.('input, textarea, select, [contenteditable="true"]')) return;
        // Runs in capture, before an open menu or panel uses Esc to close itself: leave Esc to those.
        if (!this.mirror.menu.hidden || !this.dropdown.hidden) return;
        if ([this.primary, ...this.rooms].some(slot => slot?.client?.ui.contextMenu.isOpen() || slot?.client?.ui.brushCatalog?.isVisible?.())) return;
        const open = [this.chatOwner, this.active, ...this.rooms].filter(slot => slot?.client?.chat.active);
        const owner = open[0], client = owner?.client;
        if (!client) return;
        // A chat holding the keyboard is the active dialog, and its room's closedialog shortcut closes it.
        // That shortcut only runs for the active room, so a chat held in another room is closed here.
        const handler = client.ui.dialogHandler;
        const heldElsewhere = handler.activeDialog === client.chat && owner !== this.active;
        if ((handler.activeDialog && !heldElsewhere) || handler.confirmationContainer.children().length) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        client.chat.hide();
      }, true);
      document.addEventListener("keydown", event => {
        const slot = this.rooms.find(room => room.frame && room.client.ui.contextMenu.isOpen());
        if (!slot) return;
        slot.client.ui.contextMenu.key(event);
        if (event.defaultPrevented) event.stopImmediatePropagation();
      }, true);
    }

    // Holding Space turns the whole drawing area into a pan surface. The workspace handles it
    // itself so it works over empty space and every board, and no room receives the input.
    initSpacePan() {
      this.spaceHeld = false;
      this.panning = null;
      this.panCursor = element("div", "flock-room-pan-cursor");
      this.panCursor.innerHTML = '<i class="fas fa-arrows-alt fa-lg"></i>';
      this.panCursor.hidden = true;
      document.body.append(this.panCursor);
      const editable = target => Boolean(target?.closest?.('input, textarea, select, [contenteditable="true"]'));
      const inArea = target => this.multi && Boolean(target?.closest) &&
        (this.primary.client.drawingArea.contains(target) || this.root.contains(target) ||
          this.boards.contains(target));
      const place = event => {
        this.panCursor.style.left = event.clientX + "px";
        this.panCursor.style.top = event.clientY + "px";
      };
      const setHeld = held => {
        if (this.spaceHeld === held) return;
        this.spaceHeld = held;
        document.body.classList.toggle("flock-room-space-pan", held);
        this.panCursor.hidden = !held;
        if (held) {
          this.hideRoomCursors();
        } else {
          this.panning = null;
          // A pan slides boards under a still pointer, so no pointerenter fires for the one now under it.
          // Hit-test again: the last move's target was found before the boards moved.
          // Not while a button from the pan is still down, or with the pointer outside the window.
          if (overPoint && !overPoint.buttons) this.activateBoardAt(document.elementFromPoint(overPoint.x, overPoint.y), overPoint.type);
        }
      };
      let overTarget = null, overPoint = null;
      window.addEventListener("pointermove", event => {
        overTarget = event.target;
        overPoint = { x: event.clientX, y: event.clientY, type: event.pointerType, buttons: event.buttons };
        if (!event.buttons && !this.spaceHeld) this.activateBoardAt(event.target);
      }, { capture: true, passive: true });
      for (const type of ["pointerdown", "pointerup"]) {
        window.addEventListener(type, event => { if (overPoint) overPoint.buttons = event.buttons; }, { capture: true, passive: true });
      }
      document.addEventListener("pointerout", event => { if (!event.relatedTarget) overPoint = null; }, { capture: true, passive: true });
      window.addEventListener("keydown", event => {
        if (event.code !== "Space" || !this.multi || editable(event.target) || event.ctrlKey || event.altKey || event.metaKey) return;
        if (this.active?.client.hasOverlay()) return;
        // The text tool types spaces, so leave Space to the room while the pointer is on a board.
        // Over empty space it still pans.
        if (this.active?.client.room.myself?.surface?.getCurrentBrush() === "text" &&
            this.rooms.some(slot => slot.client.ui.boardContainer[0].contains(overTarget))) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        setHeld(true);
      }, true);
      window.addEventListener("keyup", event => {
        if (event.code !== "Space" || !this.spaceHeld) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        setHeld(false);
      }, true);
      window.addEventListener("blur", () => setHeld(false));
      const swallow = event => { event.preventDefault(); event.stopImmediatePropagation(); };
      for (const type of ["pointerdown", "mousedown", "touchstart", "pointerover", "pointerenter", "mouseover", "contextmenu", "dblclick"]) {
        window.addEventListener(type, event => {
          if (!this.spaceHeld || !inArea(event.target)) return;
          swallow(event);
          if (type === "pointerdown" && event.button === 0) {
            this.panning = { id: event.pointerId, x: event.clientX, y: event.clientY };
            place(event);
          }
        }, true);
      }
      window.addEventListener("pointermove", event => {
        if (!this.spaceHeld) return;
        place(event);
        if (this.panning && event.pointerId === this.panning.id) {
          this.panPlane(event.clientX - this.panning.x, event.clientY - this.panning.y);
          this.panning.x = event.clientX;
          this.panning.y = event.clientY;
          swallow(event);
        } else if (inArea(event.target)) swallow(event);
      }, true);
      for (const type of ["pointerup", "pointercancel"]) {
        window.addEventListener(type, event => {
          if (!this.spaceHeld || !inArea(event.target) && !this.panning) return;
          this.panning = null;
          swallow(event);
        }, true);
      }
      for (const type of ["mousemove", "mouseup", "click", "touchmove"]) {
        window.addEventListener(type, event => {
          if (this.spaceHeld && (this.panning || inArea(event.target))) swallow(event);
        }, true);
      }
    }

    // Make the board under the pointer the active one, when it isn't already.
    // After Space is let go, also tell that room the pointer is over its board: FlockMod learns it
    // from pointerenter, which Space swallowed, and until then it shows no drawing cursor.
    activateBoardAt(target, pointerType = null) {
      if (!this.multi || !target) return;
      const slot = this.rooms.find(room => room.client?.ui.boardContainer?.[0]?.contains(target));
      if (!slot || slot.client.hasOverlay?.()) return;
      const ui = slot.client.ui;
      if (pointerType) {
        ui.pointerInBoard = true;
        ui.pointerInBoardType = pointerType;
      }
      if (slot === this.active) return;
      ui.onFocus = true;
      this.select(slot, true);
    }

    // Move every board by the same amount, keeping their places on the shared plane.
    panPlane(dx, dy) {
      if (!this.plane || (!dx && !dy)) return;
      this.applyingPlane = true;
      try {
        for (const slot of this.rooms) {
          const node = slot.client.ui.boardContainer[0];
          node.style.left = (parseFloat(node.style.left || 0) + dx) + "px";
          node.style.top = (parseFloat(node.style.top || 0) + dy) + "px";
          slot.client.ui.updateViewLimits();
        }
        this.plane = { ...this.plane, x: this.plane.x + dx, y: this.plane.y + dy };
      } finally { this.applyingPlane = false; }
      this.scheduleLayout();
    }

    // Hide both the local pointer and the drawing cursor shared with this room.
    hideRoomCursors(except = null) {
      for (const slot of this.rooms) {
        if (slot === except) continue;
        const ui = slot.client.ui;
        ui.overBoard = false;
        ui.hovering = false;
        ui.mousePointer.cursor("auto");
        ui.mousePointer.hide();
        slot.client.room.myself?.surface.penHide();
      }
    }

    createTabs(slot, label) {
      const tabs = slot.client.screen.ownerDocument.createElement("div");
      tabs.className = "flock-room-tabs flock-room-native-tabs";
      tabs.hidden = true;
      tabs.setAttribute("role", "tablist");
      tabs.setAttribute("aria-label", label);
      return tabs;
    }

    renderNativeTabs() {
      for (const slot of this.rooms) {
        for (const tabs of [slot.client.chatTabs]) {
          tabs.replaceChildren(...this.rooms.map(room => {
            const tab = tabs.ownerDocument.createElement("button");
            tab.type = "button";
            tab.className = "flock-room-button flock-room-tab";
            tab.textContent = "#" + (room.name.length > 8 ? room.name.slice(0, 8) + "..." : room.name);
            tab.title = "#" + room.name;
            if (room.unread > 0) {
              const badge = tabs.ownerDocument.createElement("span");
              badge.className = "flock-room-tab-badge";
              badge.textContent = room.unread > 99 ? "99+" : String(room.unread);
              badge.setAttribute("aria-label", room.unread + " unread messages in #" + room.name);
              tab.append(badge);
            }
            tab.setAttribute("role", "tab");
            tab.setAttribute("aria-selected", String(room === (this.chatOwner?.client.chat.active ? this.chatOwner : this.active)));
            tab.addEventListener("click", () => this.select(room));
            return tab;
          }));
        }
      }
      this.renderUserSections();
      this.renderPmLists();
      this.updateChatCounter();
    }

    // Private chats belong to one room, and two rooms can each hold a "@bob" or an anonymous user with
    // the same name. Every PM tab says which room it is in, and each room's chat lists the PM tabs of
    // the other rooms too, so none are lost behind the room that is not showing.
    renderPmLists() {
      for (const host of this.rooms) {
        const client = host.client;
        const own = client.chat.content?.[0];
        if (!own) continue;
        for (const caption of own.querySelectorAll(".sidebarElements .channelTitle[data-type=user] .channelCaption")) {
          const tag = caption.querySelector(":scope > .flock-room-pm-room");
          if (!this.multi) tag?.remove();
          else if (!tag) caption.append(element("span", "flock-room-pm-room", " #" + host.name));
          else if (tag.textContent !== " #" + host.name) tag.textContent = " #" + host.name;
        }
        const list = client.pmList;
        if (!list) continue;
        const items = [];
        if (this.multi) {
          for (const other of this.rooms) {
            if (other === host) continue;
            const channels = other.client.chat.content?.[0]?.querySelectorAll(".sidebarElements .channelTitle[data-type=user]") || [];
            for (const channel of channels) {
              const name = channel.getAttribute("data-name");
              const item = element("button", "flock-room-button flock-room-pm");
              item.classList.toggle("offline", channel.classList.contains("offline"));
              item.classList.toggle("ignored", channel.classList.contains("ignored"));
              item.append(element("span", "flock-room-pm-name", "@" + name), element("span", "flock-room-pm-room", " #" + other.name));
              const unread = channel.querySelector(".channelIcons > .badge")?.textContent;
              if (unread) item.append(element("span", "flock-room-tab-badge", unread));
              item.title = "Private chat with " + name + " in #" + other.name;
              item.addEventListener("click", () => {
                this.select(other);
                other.client.chat.selectChannel(name, "user");
              });
              items.push(item);
            }
          }
        }
        list.hidden = items.length === 0;
        list.replaceChildren(...items);
      }
    }

    schedulePmLists() {
      if (this.pmPending) return;
      this.pmPending = true;
      queueMicrotask(() => {
        this.pmPending = false;
        this.renderPmLists();
      });
    }

    // The topbar chat badge shows every room's unread messages together. Rooms only
    // count real chat messages; join and leave events never add to their unread count.
    updateChatCounter() {
      const topbar = this.primary?.client.ui.topbar;
      if (!topbar) return;
      const slots = this.rooms.length ? this.rooms : [this.primary];
      const total = slots.reduce((sum, slot) => sum + (slot.unread || 0), 0);
      const pm = slots.some(slot => slot.unread > 0 && slot.unreadType === "pm");
      topbar.setCounter("chatButton", total, pm ? "secondary" : "danger");
    }

    renderUserSections() {
      for (const slot of this.rooms) {
        const client = slot.client;
        if (!client.userSections || !client.userTable) continue;
        client.userSections.before(client.userTable);
        client.userSections.replaceChildren();
        client.userSections.hidden = !this.multi;
        if (!this.multi) continue;
        // The active room's users come first; the rest keep their join order.
        // A room with a flagged troll goes above the others so its users can be muted quickly.
        const base = this.active && this.rooms.includes(this.active)
          ? [this.active, ...this.rooms.filter(room => room !== this.active)] : this.rooms;
        const hasTroll = room => !!room.client.userTable?.querySelector("tr.troll:not(.flock-mirror-guest)");
        const ordered = [...base.filter(hasTroll), ...base.filter(room => !hasTroll(room))];
        for (const room of ordered) {
          const section = client.userSections.ownerDocument.createElement("section");
          section.className = "flock-room-user-section";
          const label = client.userSections.ownerDocument.createElement("button");
          label.type = "button";
          label.className = "flock-room-button flock-room-user-heading";
          label.textContent = "#" + room.name;
          label.setAttribute("aria-pressed", String(room === this.active));
          label.addEventListener("click", () => this.select(room));
          section.append(label);
          const table = room === slot ? client.userTable : room.client.userTable?.cloneNode(true);
          if (table) {
            if (room !== slot) {
              table.removeAttribute("id");
              table.querySelectorAll("[id]").forEach(node => node.removeAttribute("id"));
              table.addEventListener("pointerdown", event => {
                event.stopPropagation();
                if (event.button === 0) this.select(room);
              });
              table.addEventListener("contextmenu", event => {
                event.stopPropagation();
                const name = event.target.closest("tr[name]")?.getAttribute("name");
                if (!name) return;
                const ui = room.client.ui;
                const row = ui.sidebar.userList.rowFor(name)[0];
                if (!row) return;
                this.select(room);
                ui.contextMenu.openFromEvent(event, row);
              });
            }
            section.append(table);
          }
          client.userSections.append(section);
        }
      }
    }

    createSlot(frame = null) {
      const slot = { id: ++this.nextId, frame, client: null, name: "", connected: false };
      slot.board = element("section", "flock-room-board");
      const header = element("div", "flock-room-board-header");
      slot.label = element("button", "flock-room-button flock-room-name");
      slot.label.addEventListener("click", () => this.select(slot));
      slot.state = element("span", "flock-room-state");
      slot.close = element("button", "flock-room-button flock-room-close", "×");
      slot.close.addEventListener("click", () => this.close(slot));
      header.append(slot.label, slot.state, slot.close);
      slot.surface = element("div", "flock-room-board-surface");
      slot.board.append(header, slot.surface);
      return slot;
    }

    attach(child, client) {
      const slot = child === window ? this.createSlot() : this.warm;
      if (!slot || (slot.frame && slot.frame.contentWindow !== child)) return null;
      if (child === window) {
        this.primary = slot;
        const item = this.entry = element("li", "nav-item flock-room-entry-item");
        item.hidden = true;
        this.add = element("button", "btn btn-sm btn-secondary flock-room-entry", "Add room");
        // A second press on Add room closes the list it opened.
        this.add.addEventListener("click", event => this.picker ? this.close(this.picker) : this.openPicker(event.currentTarget));
        item.append(this.add);
        const leave = client.ui.topbar.container[0].querySelector('a[name="leaveButton"]');
        this.leaveItem = leave.closest("li");
        this.watchBottombar(client);
        // Left of FlockMod's own buttons: the bar is right-aligned, so theirs stay put.
        this.leaveItem.parentNode.prepend(item, this.mirror.item);
      }
      slot.client = client;
      if (slot === this.picker) {
        this.status.textContent = "Loading rooms…";
      }
      return slot;
    }

    ensureWarm() {
      if (this.warm || !this.rooms.length || this.atRoomLimit()) return;
      const frame = element("iframe", "flock-room-frame");
      frame.classList.add("flock-room-picker-frame");
      frame.setAttribute(FRAME_ATTRIBUTE, "");
      frame.setAttribute("allow", "fullscreen; clipboard-write");
      frame.title = "Room picker";
      frame.src = "/draw/";
      const slot = this.createSlot(frame);
      this.warm = slot;
      document.body.append(frame);
    }

    atRoomLimit(reserved = 0) {
      return this.rooms.length + Number(Boolean(this.mirror.slot)) + reserved >= this.roomLimit;
    }

    // Hands the idle background lobby client to Mirror, if it is ready.
    takeWarm() {
      const warm = this.warm;
      const socket = warm?.client?.socket;
      if (!warm || warm === this.picker || warm.joining || warm.resumed || !socket?.connected || !socket.negotiated ||
          !warm.client.ui.loginDialog?.active) return null;
      this.warm = null;
      warm.mirrorGuest = true;
      clearTimeout(warm.loadTimer);
      return warm;
    }

    removeWarm() {
      const warm = this.warm;
      if (!warm) return;
      if (this.picker === warm) {
        this.picker = null;
        this.dropdown.hidden = true;
        clearTimeout(this.previewTimer);
        clearTimeout(this.joinTimer);
        clearTimeout(warm.loadTimer);
      }
      this.warm = null;
      warm.client?.stop();
      warm.frame.remove();
    }

    openPicker(anchor = this.add) {
      if (this.picker || !this.rooms.length || this.atRoomLimit()) return;
      this.ensureWarm();
      const slot = this.picker = this.warm;
      this.dropdown.hidden = false;
      const bounds = anchor.getBoundingClientRect();
      this.dropdown.style.left = Math.max(4, Math.min(bounds.left, innerWidth - 364)) + "px";
      this.dropdown.style.top = bounds.bottom + "px";
      this.roomInput.value = "";
      this.roomPassword.value = "";
      this.roomPassword.hidden = true;
      this.roomChoices.replaceChildren();
      this.preview.hidden = true;
      this.previewRoom = null;
      clearTimeout(this.previewTimer);
      this.joinButton.disabled = true;
      this.status.textContent = "Loading rooms…";
      this.status.classList.add("flock-room-loading");
      if (slot.roomChoices) this.showRoomChoices(slot, slot.roomChoices, true);
      clearTimeout(slot.loadTimer);
      slot.loadTimer = setTimeout(() => {
        if (this.picker !== slot) return;
        slot.failed = true;
        this.status.classList.remove("flock-room-loading");
        this.status.textContent = "Rooms didn’t load. Cancel and try again.";
      }, 20000);
      // Never send overlapping requests: joining must wait for the response,
      // since the native response handler otherwise reopens the lobby.
      if (slot.roomChoices && !slot.refreshing && slot.client?.socket.connected && slot.client.socket.negotiated) {
        slot.refreshing = true;
        slot.client.socket.send({ command: "LOBBY", option: "ROOMS" }, true);
      }
      this.render();
      this.roomInput.focus();
    }

    showRoomChoices(slot, rooms, fromCache = false) {
      if (!fromCache) {
        slot.refreshing = false;
        slot.failed = false;
        slot.roomChoices = rooms || [];
      }
      if (slot !== this.picker) return;
      if (!fromCache) clearTimeout(slot.loadTimer);
      this.status.classList.remove("flock-room-loading");
      const bridge = window.flockBridge;
      const bridgeRooms = bridge?.connected && bridge.rooms?.size ? bridge.rooms : null;
      const choices = (rooms || []).slice().sort((a, b) => b.usercount - a.usercount || String(a.name).localeCompare(String(b.name)));
      this.roomChoices.replaceChildren(...choices.map(room => {
        const choice = element("button", "flock-room-choice", "#" + room.name + " (" + room.usercount + ")");
        const active = bridgeRooms?.get(String(room.name).toLowerCase())?.active15;
        if (Number.isFinite(active)) {
          const badge = element("span", "flock-room-active", " " + active + " active");
          badge.style.opacity = "0.7";
          choice.append(badge);
        }
        choice.addEventListener("click", () => {
          this.roomInput.value = room.name;
          for (const other of this.roomChoices.children) other.setAttribute("aria-selected", String(other === choice));
          this.selectPreview(slot, room);
        });
        return choice;
      }));
      this.joinButton.disabled = slot.refreshing || this.atRoomLimit();
      this.status.textContent = this.atRoomLimit() ? "Leave a room to join another." : choices.length ? "Choose a room" : "No rooms found.";
    }

    selectPreview(slot, room) {
      clearTimeout(this.previewTimer);
      this.previewRoom = room.name;
      this.preview.hidden = false;
      this.previewName.textContent = "#" + room.name;
      this.previewImages.replaceChildren();
      if (room.background) this.previewImages.style.backgroundColor = room.background;
      this.previewStatus.textContent = "Loading preview…";
      this.previewStatus.classList.add("flock-room-loading");
      slot.client.socket.send({ command: "LOBBY", option: "GETTHUMB", room: room.name }, true);
      this.previewTimer = setTimeout(() => {
        if (this.picker !== slot || this.previewRoom !== room.name) return;
        this.previewStatus.classList.remove("flock-room-loading");
        this.previewStatus.textContent = "Preview didn’t load.";
      }, 15000);
    }

    showRoomPreview(slot, room, thumbnail) {
      if (slot !== this.picker || room !== this.previewRoom) return;
      clearTimeout(this.previewTimer);
      const sources = thumbnail && typeof thumbnail === "object" ? Object.values(thumbnail).filter(src => typeof src === "string" && src) : [];
      this.previewImages.replaceChildren();
      if (!sources.length) {
        this.previewStatus.classList.remove("flock-room-loading");
        this.previewStatus.textContent = "No preview available.";
        return;
      }
      let remaining = sources.length, loaded = 0;
      const selected = this.previewRoom;
      for (const src of sources) {
        const img = document.createElement("img");
        img.alt = "";
        img.onload = img.onerror = event => {
          if (slot !== this.picker || this.previewRoom !== selected) return;
          if (event.type === "load") loaded++;
          if (--remaining === 0) {
            this.previewStatus.classList.remove("flock-room-loading");
            this.previewStatus.textContent = loaded ? "" : "Preview didn’t load.";
          }
        };
        this.previewImages.append(img);
        img.src = src;
      }
    }

    joinPickerRoom() {
      const name = this.roomInput.value.trim();
      if (!name || !this.picker?.client || !this.picker.roomChoices || !this.picker.client.socket.connected ||
          !this.picker.client.socket.negotiated || this.atRoomLimit() || this.picker.joining || this.picker.refreshing) return;
      if (!this.picker.client.canJoin(name)) {
        this.status.textContent = "This room is already open.";
        return;
      }
      this.picker.joining = true;
      this.picker.client.joinRoom(name, this.roomPassword.value);
      this.status.textContent = "Joining room…";
      this.status.classList.add("flock-room-loading");
      clearTimeout(this.joinTimer);
      this.joinTimer = setTimeout(() => {
        if (this.picker) this.roomJoinFailed(this.picker, "TIMEOUT");
      }, 20000);
    }

    roomJoinFailed(slot, code) {
      if (slot !== this.picker || code === "REDIRECT") return;
      clearTimeout(this.joinTimer);
      // A timeout is not a server rejection; a late success may still arrive.
      slot.joining = code === "TIMEOUT";
      this.status.classList.remove("flock-room-loading");
      if (code === "PWDREQUIRED" || code === "PWDWRONG") {
        this.roomPassword.hidden = false;
        this.status.textContent = code === "PWDWRONG" ? "Incorrect room password." : "Enter the room password.";
        this.roomPassword.focus();
      } else {
        const messages = { ROOMFULL: "This room is full.", ROOMBANNED: "You are banned from this room.",
          TOO_MANY_CONNECTIONS: "Too many room connections.", TIMEOUT: "Joining timed out. Cancel and try again." };
        this.status.textContent = messages[code] || "Couldn’t join this room. Try again.";
      }
    }

    joined(slot, name) {
      slot.client.attachUserTabs();
      slot.client.attachPmList();
      this.previousActive = this.active;
      if (slot.name !== name) {
        if (this.mirror.slot?.source === slot) this.mirror.stop("", false);
        slot.mirrorArea = null;
        slot.password = "";
      }
      if (slot.enterRequest?.room.toLowerCase() === name.toLowerCase()) {
        slot.password = slot.enterRequest.roompwd || slot.password;
      }
      slot.enterRequest = null;
      slot.name = name;
      slot.connected = true;
      if (slot === this.picker) {
        clearTimeout(this.joinTimer);
        this.picker = null;
        this.warm = null;
        slot.joining = false;
        this.dropdown.hidden = true;
        slot.frame.classList.remove("flock-room-picker-frame");
        slot.frame.title = "#" + name;
        this.active = slot;
      }
      const newRoom = !this.rooms.includes(slot);
      if (newRoom) {
        this.rooms.push(slot);
      }
      this.active ||= slot;
      if (slot.frame) slot.client.mountSurfaces();
      if (this.rooms.length > 1 || slot.frame) this.mountBoards();
      this.render();
      if (newRoom && this.rooms.length > 1) this.fitPlane();
      this.ensureWarm();
    }

    mountBoards() {
      const area = this.primary.client.drawingArea;
      const viewportWidth = Math.max(1, area.clientWidth - 80);
      const viewportHeight = Math.max(1, area.clientHeight - 80);
      const scale = this.plane?.scale || 0.75;
      for (const slot of this.rooms) {
        const client = slot.client;
        const board = client.ui.boardContainer[0];
        if (!client.boardHome) {
          client.boardHome = board.parentNode;
          client.boardNext = board.nextSibling;
          client.boardOriginalStyle = board.getAttribute("style");
          client.boardOriginalScale = client.room.board.scale;
          client.boardLayoutObserver = new MutationObserver(() => this.scheduleLayout());
          client.boardLayoutObserver.observe(board, { attributes: true, attributeFilter: ["style", "class"] });
          // A board can be adopted into another document, but its room still
          // controls the native cursor through its original document body.
          const body = client.ui.mousePointer.container[0].ownerDocument.body;
          const updateCursor = () => { board.style.cursor = body.style.cursor; };
          client.boardCursorObserver = new MutationObserver(updateCursor);
          client.boardCursorObserver.observe(body, { attributes: true, attributeFilter: ["style"] });
          updateCursor();
          board.addEventListener("pointerenter", event => {
            if (event.buttons || this.spaceHeld || !this.rooms.includes(slot)) return;
            client.ui.onFocus = true;
            this.select(slot, true);
          });
          board.addEventListener("pointerleave", event => {
            if (event.buttons || !this.rooms.includes(slot)) return;
            client.ui.overBoard = false;
            client.ui.mousePointer.cursor("auto");
            client.ui.mousePointer.hide();
          });
          board.addEventListener("pointerdown", () => {
            client.ui.onFocus = true;
            this.select(slot, true);
          }, true);
        }
        if (board.parentNode !== area) {
          area.append(board);
          client.boardBridgeCleanup = slot.frame?.contentWindow.installFlockBoardInputBridge?.(document, board);
        }
        if (slot.frame && client.ui.mousePointer.pointer[0].parentNode !== document.body) {
          document.body.append(client.ui.mousePointer.pointer[0]);
        }
        board.classList.add("flock-room-shared-board");
        if (!slot.placed) {
          // A room's native join handler performs a delayed fit and center.
          // Keep it from overwriting the position assigned in the shared area.
          if (!slot.initialFit) {
            const fit = client.ui.fitToScreen;
            const center = client.ui.centerBoard;
            slot.initialFit = { fit, center };
            client.ui.fitToScreen = function (...args) {
              if (!slot.positioning) return fit.apply(this, args);
            };
            client.ui.centerBoard = function (...args) {
              if (!slot.positioning) return center.apply(this, args);
            };
          }
          slot.positioning = true;
          clearTimeout(slot.positioningTimer);
          // The room's own delayed fit and center arrive relative to when its board
          // becomes visible, which can be well after joining on a slow connection.
          // layout() starts the short settle timer once the board has a real size;
          // this long timer is only a failsafe.
          slot.positionSettling = false;
          slot.positioningTimer = setTimeout(() => {
            slot.positioning = false;
          }, 30000);
          const roomBoard = client.room.board;
          roomBoard.changeScale(scale + SCALE_EPSILON);
          board.style.transformOrigin = "0 0";
          // Place against the current plane, not the room's transient join index.
          // Existing positions can have changed with pan, zoom, or a room leaving.
          const occupied = this.rooms.filter(other => other !== slot && other.placed).map(other => {
            const pos = other.world && this.plane ? {
              x: this.plane.x + other.world.x * scale,
              y: this.plane.y + other.world.y * scale
            } : other.awaitingPlacement;
            return { left: pos.x, top: pos.y - BOARD_TITLE_HEIGHT * scale,
              right: pos.x + other.client.room.board.canvasWidth * scale,
              bottom: pos.y + other.client.room.board.canvasHeight * scale };
          });
          const { x, y } = placeBoard(occupied, roomBoard.canvasWidth * scale,
            (roomBoard.canvasHeight + BOARD_TITLE_HEIGHT) * scale, viewportWidth, viewportHeight, scale);
          board.style.left = x + "px";
          board.style.top = y + "px";
          const bounds = area.getBoundingClientRect();
          const actual = board.getBoundingClientRect();
          if (actual.width && actual.height) {
            board.style.left = (x + bounds.left + x - actual.left) + "px";
            board.style.top = (y + bounds.top + y - actual.top) + "px";
          }
          slot.awaitingPlacement = { x, y };
          client.ui.updateViewLimits();
          slot.placed = true;
        }
      }
      this.setupSharedPlane();
      this.mountSidebar(this.active);
    }

    setupSharedPlane() {
      const area = this.primary.client.drawingArea.getBoundingClientRect();
      if (!this.plane) this.plane = { x: 0, y: 0, scale: this.rooms[0].client.room.board.scale };
      for (const slot of this.rooms) {
        const client = slot.client;
        const board = client.room.board;
        if (!slot.world) {
          const bounds = client.ui.boardContainer[0].getBoundingClientRect();
          if (slot.awaitingPlacement) {
            slot.world = { x: (slot.awaitingPlacement.x - this.plane.x) / this.plane.scale,
              y: (slot.awaitingPlacement.y - this.plane.y) / this.plane.scale };
          } else if (bounds.width && bounds.height) {
            slot.world = { x: (bounds.left - area.left - this.plane.x) / this.plane.scale,
              y: (bounds.top - area.top - this.plane.y) / this.plane.scale };
          }
        }
        if (client.planeHooks) continue;
        const ui = client.ui;
        const hooks = client.planeHooks = { move: ui.moveBoard, zoom: ui.zoomToScreenPoint, scale: board.changeScale,
          fit: slot.initialFit?.fit || ui.fitToScreen, center: slot.initialFit?.center || ui.centerBoard };
        const workspace = this;
        ui.moveBoard = function (...args) {
          const result = hooks.move.apply(this, args);
          if (workspace.multi && !workspace.applyingPlane) workspace.followBoard(slot);
          return result;
        };
        ui.zoomToScreenPoint = function (...args) {
          if (!workspace.multi || workspace.applyingPlane) return hooks.zoom.apply(this, args);
          workspace.applyingPlane = true;
          try {
            if (args[2] === "zoomIn" || args[2] === "zoomOut") {
              // One proportional step at every scale: 10% with the mod's smaller zoom step, 25% without, 5% with Shift.
              const direction = args[2] === "zoomIn" ? 1 : -1;
              const factor = this.holdingSHIFT ? 1.05 : (board.zoomStep < 0.25 ? 1.1 : 1.25);
              const grid = localStorage.getItem("preciseZoomDisplay") === "true" ? 1000 : 100;
              let target = Math.round((direction > 0 ? board.scale * factor : board.scale / factor) * grid) / grid;
              if (target === board.scale) target += direction / grid;
              target = Math.max(0.05, Math.min(board.maxZoom, target));
              args[2] = target / board.scale;
            }
            return hooks.zoom.apply(this, args);
          }
          finally { workspace.applyingPlane = false; workspace.followBoard(slot); }
        };
        board.changeScale = function (...args) {
          const result = hooks.scale.apply(this, args);
          if (workspace.multi && !workspace.applyingPlane) workspace.followBoard(slot);
          return result;
        };
        ui.fitToScreen = function (...args) {
          if (!workspace.multi) return hooks.fit.apply(this, args);
          if (!slot.positioning) workspace.fitPlane();
        };
        ui.centerBoard = function (...args) {
          if (!workspace.multi) return hooks.center.apply(this, args);
          if (!slot.positioning) workspace.centerPlane();
        };
      }
    }

    // Native Flock controls update one board; apply the resulting camera change
    // to every room while retaining their positions in shared world space.
    followBoard(source) {
      if (!this.plane || !source.world || this.applyingPlane) return;
      const area = this.primary.client.drawingArea.getBoundingClientRect();
      const bounds = source.client.ui.boardContainer[0].getBoundingClientRect();
      const scale = source.client.room.board.scale;
      if (!scale || !bounds.width || !bounds.height) return;
      this.plane = { scale, x: bounds.left - area.left - source.world.x * scale,
        y: bounds.top - area.top - source.world.y * scale };
      this.applyingPlane = true;
      try {
        for (const slot of this.rooms) {
          if (slot === source || !slot.world) continue;
          const client = slot.client;
          client.planeHooks.scale.call(client.room.board, scale + SCALE_EPSILON);
          const node = client.ui.boardContainer[0];
          const current = node.getBoundingClientRect();
          if (!current.width || !current.height) continue;
          slot.awaitingPlacement = null;
          const x = area.left + this.plane.x + slot.world.x * scale;
          const y = area.top + this.plane.y + slot.world.y * scale;
          node.style.left = (parseFloat(node.style.left || 0) + x - current.left) + "px";
          node.style.top = (parseFloat(node.style.top || 0) + y - current.top) + "px";
          client.ui.updateViewLimits();
        }
      } finally { this.applyingPlane = false; }
      this.scheduleLayout();
    }

    fitPlane() {
      if (!this.rooms.length || !this.plane) return;
      const area = this.primary.client.drawingArea.getBoundingClientRect();
      const minX = Math.min(...this.rooms.map(slot => slot.world.x));
      const minY = Math.min(...this.rooms.map(slot => slot.world.y)) - BOARD_TITLE_HEIGHT;
      const maxX = Math.max(...this.rooms.map(slot => slot.world.x + slot.client.room.board.canvasWidth));
      const maxY = Math.max(...this.rooms.map(slot => slot.world.y + slot.client.room.board.canvasHeight));
      const fit = Math.max(0.05, Math.min(0.75, (area.width - 80) / (maxX - minX), (area.height - 80) / (maxY - minY)));
      const source = this.rooms[0];
      this.applyingPlane = true;
      try {
        const roomBoard = source.client.room.board;
        source.client.planeHooks.scale.call(roomBoard, fit);
        const scale = roomBoard.scale;
        const node = source.client.ui.boardContainer[0];
        const rect = node.getBoundingClientRect();
        const x = area.left + (area.width - (maxX - minX) * scale) / 2 + (source.world.x - minX) * scale;
        const y = area.top + (area.height - (maxY - minY) * scale) / 2 + (source.world.y - minY) * scale;
        node.style.left = (parseFloat(node.style.left || 0) + x - rect.left) + "px";
        node.style.top = (parseFloat(node.style.top || 0) + y - rect.top) + "px";
        source.client.ui.updateViewLimits();
      } finally { this.applyingPlane = false; }
      this.followBoard(source);
    }

    centerPlane() {
      if (!this.rooms.length || !this.plane) return;
      const area = this.primary.client.drawingArea.getBoundingClientRect();
      const minX = Math.min(...this.rooms.map(slot => slot.world.x));
      const minY = Math.min(...this.rooms.map(slot => slot.world.y)) - BOARD_TITLE_HEIGHT;
      const maxX = Math.max(...this.rooms.map(slot => slot.world.x + slot.client.room.board.canvasWidth));
      const maxY = Math.max(...this.rooms.map(slot => slot.world.y + slot.client.room.board.canvasHeight));
      const source = this.rooms[0];
      const node = source.client.ui.boardContainer[0];
      const rect = node.getBoundingClientRect();
      const scale = this.plane.scale;
      const x = area.left + (area.width - (maxX - minX) * scale) / 2 + (source.world.x - minX) * scale;
      const y = area.top + (area.height - (maxY - minY) * scale) / 2 + (source.world.y - minY) * scale;
      node.style.left = (parseFloat(node.style.left || 0) + x - rect.left) + "px";
      node.style.top = (parseFloat(node.style.top || 0) + y - rect.top) + "px";
      source.client.ui.updateViewLimits();
      this.followBoard(source);
    }

    restorePlane(client) {
      const hooks = client?.planeHooks;
      if (!hooks) return;
      client.ui.moveBoard = hooks.move;
      client.ui.zoomToScreenPoint = hooks.zoom;
      client.ui.fitToScreen = hooks.fit;
      client.ui.centerBoard = hooks.center;
      client.room.board.changeScale = hooks.scale;
      client.planeHooks = null;
      client.slot.initialFit = null;
    }

    mountSidebar(slot) {
      if (!slot?.client.ui.sidebar) return;
      const primarySidebar = this.primary.client.ui.sidebar.container[0];
      if (!this.sidebarAnchor) {
        this.sidebarAnchor = document.createComment("room sidebar");
        primarySidebar.before(this.sidebarAnchor);
        this.primary.client.sidebarHome = primarySidebar.parentNode;
        this.mountedSidebar = this.primary;
      }
      if (this.mountedSidebar === slot) return;
      if (this.mountedSidebar) {
        const old = this.mountedSidebar.client;
        old.ui.brushCatalog?.hide?.();
        old.sidebarParking ||= document.createDocumentFragment();
        old.sidebarParking.append(old.ui.sidebar.container[0]);
      }
      const sidebar = slot.client.ui.sidebar.container[0];
      slot.client.sidebarHome ||= sidebar.parentNode;
      this.sidebarAnchor.after(sidebar);
      this.mountedSidebar = slot;
      // The toolbar was measured while detached; size its icons for the new document.
      slot.client.ui.sidebar.adaptToolbar();
      requestAnimationFrame(() => {
        if (this.mountedSidebar === slot) slot.client.ui.sidebar.adaptToolbar();
      });
    }

    close(slot, alreadyLeft = false) {
      if (!slot) return;
      if (this.mirror.slot?.source === slot) this.mirror.stop("", false);
      if (slot === this.picker) {
        this.picker = null;
        this.dropdown.hidden = true;
        clearTimeout(this.previewTimer);
        clearTimeout(this.joinTimer);
        clearTimeout(slot.loadTimer);
        if (!slot.joining && !slot.failed) { this.render(); return; }
        // A pending join cannot be cancelled on the socket; dispose that client.
        this.warm = null;
      }
      if (slot === this.chatOwner) this.chatOwner = null;
      this.rooms = this.rooms.filter((item) => item !== slot);
      if (this.active === slot) this.active = this.rooms[0] || null;
      if (this.mountedSidebar === slot && this.active) this.mountSidebar(this.active);
      slot.connected = false;
      slot.name = "";
      slot.password = "";
      slot.enterRequest = null;
      slot.mirrorArea = null;
      if (slot.frame) {
        this.restorePlane(slot.client);
        clearTimeout(slot.loadTimer);
        slot.client?.boardBridgeCleanup?.();
        slot.client?.boardLayoutObserver?.disconnect();
        slot.client?.boardCursorObserver?.disconnect();
        slot.client?.ui.mousePointer.pointer.remove();
        slot.client?.ui.boardContainer[0].remove();
        slot.client?.unmountSurfaces();
        slot.client?.stop();
        slot.frame.remove();
        if (!this.rooms.length && !this.primary.connected) this.primary.client.leavePrimary();
      } else if (!alreadyLeft) {
        if (this.rooms.length) {
          slot.client.socket.send({ command: "USERSET", action: "Leave" }, true);
          slot.client.socket.execFrame();
        } else slot.client.leavePrimary();
      }
      this.render();
      if (!this.rooms.length && this.warm) {
        this.removeWarm();
        this.render();
      } else this.ensureWarm();
    }

    select(slot, preserveChat = false) {
      if (!this.rooms.includes(slot) || (this.active === slot &&
          (preserveChat || !this.chatOwner?.client.chat.active || this.chatOwner === slot))) return;
      this.syncPendingTools?.(slot);
      const oldChatSlot = this.chatOwner || this.active;
      const oldChat = oldChatSlot?.client.chat;
      const chatOpen = Boolean(oldChat?.active);
      const geometry = chatOpen ? oldChat.form.attr("style") : null;
      if (chatOpen && !preserveChat) {
        oldChat.formHolder.stop(true, true);
        oldChat.hide();
        oldChat.formHolder.stop(true, true);
      }
      const previousSlot = this.active;
      this.active = slot;
      if (this.multi && previousSlot && previousSlot !== slot) this.hideRoomCursors(slot);
      if (this.multi) this.mountSidebar(slot);
      if (chatOpen && !preserveChat) {
        const nextChat = slot.client.chat;
        nextChat.formHolder.stop(true, true);
        nextChat.show();
        nextChat.formHolder.stop(true, true);
        if (geometry) nextChat.form.attr("style", geometry);
        slot.client.attachChatTabs();
        nextChat.changed();
      }
      this.chatOwner = chatOpen ? (preserveChat ? oldChatSlot : slot) : null;
      this.mirror.render();
      this.renderSelection();
      this.layout();
    }

    render() {
      this.multi = this.rooms.length > 1 || Boolean(this.rooms[0]?.frame);
      if (!this.multi && this.rooms[0] === this.primary && this.primary.placed) {
        this.mountSidebar(this.primary);
        const client = this.primary.client;
        const board = client.ui.boardContainer[0];
        board.classList.remove("flock-room-shared-board");
        this.restorePlane(client);
        if (client.boardOriginalStyle == null) board.removeAttribute("style");
        else board.setAttribute("style", client.boardOriginalStyle);
        client.room.board.changeScale(client.boardOriginalScale);
        client.view = null;
        client.chatTabs.hidden = true;
        client.ui.updateViewLimits();
        this.primary.placed = false;
        this.primary.world = null;
        this.plane = null;
      }
      this.root.hidden = !this.multi && !this.picker;
      if (this.multi) this.primary.client.mountSurfaces();
      else this.primary.client.unmountSurfaces();
      this.root.classList.toggle("flock-room-picker-open", Boolean(this.picker));
      this.root.classList.toggle("flock-room-single-board", !this.multi);
      this.entry.hidden = !this.rooms.length;
      // With several boards each one has its own close button, so the topbar Leave button is redundant.
      // It keeps its space so the buttons around it don't move.
      if (this.leaveItem) this.leaveItem.style.visibility = this.multi ? "hidden" : "";
      this.add.disabled = !this.picker && this.atRoomLimit();
      this.add.title = this.atRoomLimit() ? "Room limit reached (" + this.roomLimit + ")" : "";
      if (this.picker) {
        this.joinButton.disabled = !this.picker.roomChoices || this.picker.refreshing || this.atRoomLimit();
        if (this.atRoomLimit()) this.status.textContent = "Leave a room to join another.";
        else if (this.status.textContent === "Leave a room to join another.") {
          this.status.textContent = this.picker.roomChoices?.length ? "Choose a room" : "No rooms found.";
        }
      }
      document.body.classList.remove("flock-room-primary-parked");
      this.boards.style.setProperty("--flock-room-count", this.rooms.length);
      this.boards.replaceChildren(...this.rooms.map((slot) => slot.board));
      // The board titles live inside FlockMod's own screen, above the canvases
      // and below its menus, sidebar and the room and Mirror dropdowns.
      const screen = this.primary?.client.screen;
      if (screen && this.boards.parentNode !== screen) screen.append(this.boards);
      this.boards.hidden = !this.multi;
      for (const slot of this.rooms) {
        slot.label.textContent = "#" + slot.name;
        slot.close.setAttribute("aria-label", "Leave #" + slot.name);
        slot.state.textContent = slot.connected ? "" : "Reconnecting…";
      }
      this.renderNativeTabs();
      this.mirror.render();
      this.renderSelection();
      this.layout();
    }

    routesBottombarButton(id) {
      return ROOM_BUTTONS.includes(id);
    }

    // The primary bottom bar is the only one on screen. Keep its room buttons showing the active
    // room's privileges (undo, room settings...) and remember the primary room's own state meanwhile.
    watchBottombar(client) {
      const bar = client.ui.bottombar;
      if (!bar || this.barOriginals) return;
      const originals = {};
      const fields = { showButton: ["hidden", false], hideButton: ["hidden", true], enableButton: ["disabled", false],
        disableButton: ["disabled", true], selectButton: ["selected", true], unselectButton: ["selected", false] };
      for (const method of Object.keys(fields)) originals[method] = bar[method].bind(bar);
      this.barOriginals = originals;
      this.barState = new Map();
      for (const id of ROOM_BUTTONS) {
        const state = this.readButton(bar, id);
        if (state) this.barState.set(id, state);
      }
      for (const [method, [field, value]] of Object.entries(fields)) {
        bar[method] = id => {
          if (ROOM_BUTTONS.includes(id)) {
            const state = this.barState.get(id) || { hidden: false, disabled: false, selected: false };
            state[field] = value;
            this.barState.set(id, state);
            if (this.active && this.active !== this.primary && this.multi) return;
          }
          originals[method](id);
        };
      }
    }

    readButton(bar, id) {
      const button = bar.container[0].querySelector('.bottombarButtons a[name="' + id + '"]');
      if (!button) return null;
      return { hidden: button.style.display === "none", disabled: button.classList.contains("disabledLink"),
        selected: button.classList.contains("selected") };
    }

    syncBottombar() {
      const bar = this.primary?.client.ui.bottombar;
      if (!bar || !this.barOriginals) return;
      const source = this.multi && this.active && this.active !== this.primary ? this.active.client.ui.bottombar : null;
      for (const id of ROOM_BUTTONS) {
        const state = source ? this.readButton(source, id) : this.barState.get(id);
        if (!state) continue;
        this.barOriginals[state.hidden ? "hideButton" : "showButton"](id);
        this.barOriginals[state.disabled ? "disableButton" : "enableButton"](id);
        this.barOriginals[state.selected ? "selectButton" : "unselectButton"](id);
      }
    }

    scheduleBottombarSync() {
      if (this.barSyncPending) return;
      this.barSyncPending = true;
      queueMicrotask(() => {
        this.barSyncPending = false;
        this.syncBottombar();
      });
    }

    renderSelection() {
      this.syncBottombar();
      this.rooms.forEach(slot => {
        const selected = slot === this.active;
        slot.board.classList.toggle("flock-room-selected", selected);
        slot.label.setAttribute("aria-pressed", String(selected));
      });
      this.renderNativeTabs();
    }

    scheduleLayout() {
      if (this.layoutPending) return;
      this.layoutPending = true;
      requestAnimationFrame(() => {
        this.layoutPending = false;
        this.layout();
      });
    }

    layout() {
      if (this.multi && this.rooms.length) {
        const area = this.primary.client.nativeDrawingRect();
        Object.assign(this.boards.style, {
          left: area.left + "px", top: area.top + "px",
          width: area.width + "px", height: area.height + "px"
        });
        for (const slot of this.rooms) {
          const board = slot.client.ui.boardContainer[0];
          let rect = board.getBoundingClientRect();
          if (slot.awaitingPlacement && rect.width && rect.height) {
            const { x, y } = slot.world && this.plane ? {
              x: this.plane.x + slot.world.x * this.plane.scale,
              y: this.plane.y + slot.world.y * this.plane.scale
            } : slot.awaitingPlacement;
            board.style.left = (parseFloat(board.style.left) + area.left + x - rect.left) + "px";
            board.style.top = (parseFloat(board.style.top) + area.top + y - rect.top) + "px";
            slot.awaitingPlacement = null;
            slot.client.ui.updateViewLimits();
            rect = board.getBoundingClientRect();
            if (this.plane) slot.world = { x: (rect.left - area.left - this.plane.x) / this.plane.scale,
              y: (rect.top - area.top - this.plane.y) / this.plane.scale };
          }
          if (slot.positioning && !slot.positionSettling && rect.width && rect.height) {
            slot.positionSettling = true;
            clearTimeout(slot.positioningTimer);
            slot.positioningTimer = setTimeout(() => { slot.positioning = false; }, 1500);
          }
          const scale = this.plane?.scale || slot.client.room.board.scale;
          Object.assign(slot.board.style, { left: (rect.left - area.left) + "px", top: (rect.top - area.top - BOARD_TITLE_HEIGHT * scale) + "px",
            width: (rect.width / scale) + "px", transform: `scale(${scale})`, transformOrigin: "top left" });
          slot.client.view = { board: area, selected: slot === this.active };
          slot.client.chatTabs.hidden = false;
          if (slot.frame) slot.frame.style.visibility = "hidden";
        }
      }
      if (!this.multi) {
        this.root.classList.remove("flock-room-overlay-open");
        this.root.style.clipPath = "";
      }
    }
  }

  class RoomClient {
    constructor(ui, room, socket, connection, $) {
      this.ui = ui;
      this.room = room;
      this.$ = $;
      this.socket = socket;
      this.connection = connection;
      this.chat = ui.chatDialog;
      this.chatHome = this.chat.formHolder[0].parentNode;
      this.screen = document.querySelector(".contentScreen");
      this.drawingArea = ui.drawingArea[0];
      this.workspace = owner || (window.flockRoomWorkspace = new Workspace());
      this.slot = this.workspace.attach(window, this);
      if (!this.slot) return;
      // Rooms the lobby list marks with a password, so Discord status never names them.
      const lobby = ui.loginDialog;
      if (lobby?.roomList) {
        const locked = this.workspace.lockedRooms ||= new Set();
        const roomList = lobby.roomList;
        lobby.roomList = function (value) {
          for (const item of value?.rooms || []) {
            const key = String(item.name).toLowerCase();
            if (item.password) locked.add(key);
            else locked.delete(key);
          }
          return roomList.apply(this, arguments);
        };
      }
      // The name of your mirror guest in this room, if it is here.
      window.flockMirrorGuestName = () => {
        const mirror = this.workspace.mirror.slot;
        return mirror?.connected && mirror.source === this.slot ? mirror.name || null : null;
      };
      const send = socket.send;
      socket.send = (payload, ...args) => {
        // An idle background client stays signed out, so Mirror can take it
        // as a guest. Add room signs it in just before joining (joinRoom).
        if (owner && payload?.command === "LOBBY" && payload.option === "RESUME" &&
            this.workspace.warm === this.slot && !this.slot.joining) {
          this.heldResume = payload;
          queueMicrotask(() => {
            const next = ui.afterResume;
            ui.afterResume = null;
            next?.();
          });
          return;
        }
        const result = send.call(socket, payload, ...args);
        if (payload?.command === "LOBBY" && payload.option === "ENTER" && typeof payload.room === "string") {
          this.slot.enterRequest = { room: payload.room, roompwd: payload.roompwd };
        }
        try {
          this.workspace.mirror.outgoing(this.slot, payload);
        } catch (error) {
          console.error("Mirror relay failed:", error);
          const slot = this.workspace.mirror.slot;
          if (slot?.source === this.slot) this.workspace.mirror.fail(slot, "The drawing connection stopped.");
        }
        return result;
      };
      this.hookMirror();
      if (owner) {
        const lobby = socket.commandRegistry.commands.LOBBY;
        const execute = lobby.execute.bind(lobby);
        lobby.execute = event => {
          // A stale lobby response must never send a joined client back to login.
          if (event.option === "ROOMS" && (this.slot.joining || this.ui.inRoom || this.workspace.rooms.includes(this.slot))) return;
          return execute(event);
        };
        $(socket).on("socketDisconnected.flockWorkspace", event => {
          if (event.intentional || this.workspace.warm !== this.slot) return;
          this.slot.roomChoices = null;
          this.slot.refreshing = false;
          this.slot.joining = false;
          if (this.workspace.picker === this.slot) {
            this.workspace.status.textContent = "Reconnecting to rooms…";
            this.workspace.status.classList.add("flock-room-loading");
            this.workspace.render();
          }
          connection.reconnect(1);
        });
      }
      const login = ui.loginDialog;
      const roomList = login.roomList.bind(login);
      login.roomList = event => {
        roomList(event);
        this.workspace.showRoomChoices(this.slot, event.rooms);
      };
      const roomPassword = login.roomPassword.bind(login);
      login.roomPassword = () => {
        if (this.slot === this.workspace.picker) {
          this.workspace.roomPassword.hidden = false;
          this.workspace.status.classList.remove("flock-room-loading");
          this.workspace.status.textContent = "Enter the room password.";
          this.workspace.roomPassword.focus();
        } else roomPassword();
      };
      this.chatTabs = this.workspace.createTabs(this.slot, "Chat rooms");
      this.attachChatTabs();
      this.chatTabs.addEventListener("pointerdown", event => event.stopPropagation());
      $(this.chat).on("dialogOpened.flockWorkspace", () => {
        const previous = this.workspace.chatOwner;
        if (previous && previous !== this.slot && previous.client.chat.active) {
          const chat = previous.client.chat;
          chat.formHolder.stop(true, true);
          chat.hide();
          chat.formHolder.stop(true, true);
        }
        this.workspace.chatOwner = this.slot;
        queueMicrotask(() => this.attachChatTabs());
      });
      $(room).on("roomConnected.flockWorkspace", (event) => {
        if (this.slot.mirrorGuest) return;
        queueMicrotask(() => this.workspace.joined(this.slot, event.room));
      });
      $(room).on("userJoined.flockWorkspace", () => queueMicrotask(() => {
        const mirror = this.workspace.mirror;
        if (mirror.slot?.source === this.slot && mirror.slot.connected) mirror.syncTools(mirror.slot);
      }));
      $(room).on("roomDisconnected.flockWorkspace", () => {
        queueMicrotask(() => {
          if (!this.slot.name || this.slot.mirrorGuest) return;
          this.slot.connected = false;
          const mirror = this.workspace.mirror;
          if (mirror.slot?.source === this.slot) mirror.fail(mirror.slot, "Your room disconnected.");
          this.slot.state.textContent = "Reconnecting…";
          this.workspace.scheduleLayout();
        });
      });
      $(room).on("youLeft.flockWorkspace", () => {
        if (this.slot.mirrorGuest) return;
        const mirror = this.workspace.mirror;
        if (mirror.slot?.source === this.slot) mirror.stop("", false);
        queueMicrotask(() => {
          if (this.workspace.rooms.includes(this.slot)) this.workspace.close(this.slot, true);
        });
      });
      // Each room keeps its own unread count; show it on that room's chat tab.
      $(this.chat).on("unreadMessages.flockWorkspace", event => {
        this.slot.unread = event.messages || 0;
        this.slot.unreadType = event.messagetype;
        if (this.workspace.rooms.includes(this.slot)) this.workspace.renderNativeTabs();
        // The primary room's own handler sets the badge to just its count; replace that once it has run.
        queueMicrotask(() => this.workspace.updateChatCounter());
      });
      $(ui.dialogHandler).on("dialogOpened dialogClosed", () => this.workspace.scheduleLayout());
      $(ui.contextMenu).on("contextMenuShown contextMenuHidden", () => this.workspace.scheduleLayout());
      $(ui).on("sidebarCollapsed sidebarUncollapsed", () => this.workspace.scheduleLayout());
      document.addEventListener("transitionend", event => {
        if (event.target.closest?.("#sidebar, #content")) this.workspace.scheduleLayout();
      });
      new MutationObserver(() => this.workspace.scheduleLayout()).observe(this.chat.form[0], {
        attributes: true, attributeFilter: ["style", "class"]
      });
      const bottombar = owner && ui.bottombar?.container?.[0];
      if (bottombar) {
        new MutationObserver(() => {
          if (this.workspace.active === this.slot) this.workspace.scheduleBottombarSync();
        }).observe(bottombar, { attributes: true, attributeFilter: ["style", "class"], subtree: true });
      }
      const confirmation = ui.dialogHandler.confirmationContainer[0];
      if (confirmation) {
        new MutationObserver(() => this.workspace.scheduleLayout()).observe(confirmation, { childList: true });
      }
    }

    // Mirror needs a room user's strokes as FlockMod applies them, and your
    // selection as FlockMod resolved it. A failure here must never stop drawing.
    hookMirror() {
      const client = this;
      const guard = (task) => {
        try {
          task();
        } catch (error) {
          console.error("Mirror relay failed:", error);
          const mirror = client.workspace.mirror;
          if (mirror.slot?.source === client.slot) mirror.fail(mirror.slot, "The drawing connection stopped.");
        }
      };
      if (typeof NetworkCode !== "undefined" && !NetworkCode.prototype.flockMirrorHooked) {
        const execFrame = NetworkCode.prototype.execFrame;
        NetworkCode.prototype.execFrame = function (event) {
          if (event?.command === "BC" && this.user && !this.user.surface?.isMyself) {
            guard(() => client.workspace.mirror.incoming(client.slot, this.user, event));
          }
          return execFrame.call(this, event);
        };
        NetworkCode.prototype.flockMirrorHooked = true;
      }
      if (typeof PenSurface !== "undefined" && !PenSurface.prototype.flockMirrorHooked) {
        const brushParameter = PenSurface.prototype.brushParameter;
        PenSurface.prototype.brushParameter = function (parameters, brush = null) {
          if (this.isMyself && (brush ?? this.getCurrentBrush()) === "selection" &&
              ["fill", "clear", "move", "clone"].includes(parameters?.action)) {
            const selection = resolvedSelection(this);
            client.slot.lastSelection = selection && { ...selection, action: parameters.action, time: Date.now() };
          }
          return brushParameter.call(this, parameters, brush);
        };
        PenSurface.prototype.flockMirrorHooked = true;
      }
      // Your strokes as FlockMod queues them, before Step Back can hold them.
      if (typeof FrameBuffer !== "undefined" && !FrameBuffer.prototype.flockMirrorHooked) {
        const outBuffer = FrameBuffer.prototype.outBuffer;
        FrameBuffer.prototype.outBuffer = function (data, sourceId = null, eventType = null, ...rest) {
          const result = outBuffer.call(this, data, sourceId, eventType, ...rest);
          if (this.user?.surface?.isMyself) guard(() => client.workspace.mirror.queued(client.slot, data, sourceId));
          return result;
        };
        // Sends from here come from the frame buffer and were copied when
        // queued. The guest gets what was queued on the same tick.
        const execFrame = FrameBuffer.prototype.execFrame;
        FrameBuffer.prototype.execFrame = function (...args) {
          if (!this.user?.surface?.isMyself) return execFrame.apply(this, args);
          const nested = client.slot.ownFrame;
          client.slot.ownFrame = true;
          try {
            return execFrame.apply(this, args);
          } finally {
            client.slot.ownFrame = nested;
            if (!nested) guard(() => client.workspace.mirror.flush(client.slot));
          }
        };
        FrameBuffer.prototype.flockMirrorHooked = true;
      }
      const images = this.socket.commandRegistry?.commands?.IMG;
      if (images) {
        const execute = images.execute.bind(images);
        images.execute = event => {
          if (event?.action === "PARTIAL" && event.ttype === "selection") {
            guard(() => client.workspace.mirror.incomingImage(client.slot, event));
          }
          return execute(event);
        };
      }
      // FlockMod makes a new uploader for each room it joins, so bind again then.
      const bindUploader = () => {
        const toolbar = this.ui.uploader?.selectionToolbar;
        if (!toolbar || toolbar.flockMirrorBound) return;
        toolbar.flockMirrorBound = true;
        // A move that closes without an upload (a dropped connection) must not wait forever.
        this.$(this.ui.uploader).on("uploaderClosed.flockMirror", () => setTimeout(
          () => guard(() => client.workspace.mirror.endMove(client.slot)), 5000));
        // Bound after FlockMod's own handler, so Cancel has already sent its pixels back.
        this.$(toolbar).on("optionSelected.flockMirror", event => {
          if (event.option === "cancel" || event.option === "delete") {
            guard(() => client.workspace.mirror.endMove(client.slot));
            guard(() => client.workspace.mirror.uploaderAction(client.slot, event.option));
          }
        });
      };
      bindUploader();
      this.$(this.room).on("roomConnected.flockMirrorUploader", () => queueMicrotask(bindUploader));
    }

    // Joins from the background client, signing in first if it held back.
    joinRoom(name, password = "") {
      const account = this.ui.account;
      // Sign in with the account as it is now, not as it was when this loaded.
      const held = this.heldResume && account?.token
        ? { ...this.heldResume, token: account.token, username: account.username } : null;
      this.heldResume = null;
      if (!held) return this.ui.loginDialog.forceJoin(name, password);
      // Signed in now: never usable as a mirror guest, even if this join fails.
      this.slot.resumed = true;
      let done = false;
      const join = () => {
        if (done) return;
        done = true;
        if (this.ui.afterResume === join) this.ui.afterResume = null;
        this.ui.loginDialog.forceJoin(name, password);
      };
      this.ui.afterResume = join;
      setTimeout(join, 3000);
      this.socket.send(held, true);
    }

    canJoin(name) {
      // Your mirror guest joins a room you already have open.
      if (this.slot.mirrorGuest) return true;
      const key = name.trim().toLowerCase();
      return !this.workspace.rooms.some((slot) => slot !== this.slot && slot.name.toLowerCase() === key);
    }

    mirrorSelection() {
      const surface = this.room.myself?.surface;
      const brush = surface?.brushHandler.brush;
      const persistent = window.persistentSelection;
      let points = [];
      if (surface?.getCurrentBrush() === "selection" && !surface.penPressed &&
          (brush.isUsingSlate() || brush.clicks.length > 1)) {
        points = brush.getOption("selectionmode") || brush.getOption("selectiontype") ? brush.clicks : [brush.start, brush.end];
      } else if (persistent?.active) {
        points = persistent.type === "polygon" ? persistent.points : [persistent.start, persistent.end];
      }
      if (!points.length || !points.every(point => point && Number.isFinite(point.x) && Number.isFinite(point.y))) return null;
      const bounds = points.reduce((rect, point) => ({
        left: Math.min(rect.left, point.x), top: Math.min(rect.top, point.y),
        right: Math.max(rect.right, point.x), bottom: Math.max(rect.bottom, point.y)
      }), { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity });
      const x = Math.max(0, bounds.left);
      const y = Math.max(0, bounds.top);
      const w = Math.min(this.room.board.canvasWidth, bounds.right) - x;
      const h = Math.min(this.room.board.canvasHeight, bounds.bottom) - y;
      return w > 0 && h > 0 ? { x, y, w, h } : null;
    }

    // Selects the rectangle the way a drag would, then presses the selection
    // toolbar's Move, which opens the room's own image move.
    moveAreaSelection({ x, y, w, h }) {
      const surface = this.room.myself?.surface;
      if (!surface || !this.ui.selectionToolbar || this.ui.uploader?.isVisible?.()) return false;
      if (surface.getCurrentBrush() !== "selection") this.ui.sidebar?.toolbar?.select("selection");
      if (surface.getCurrentBrush() !== "selection") return false;
      surface.setBrushOption("selectionmode", false);
      surface.setBrushOption("selectiontype", false);
      // Expanding would make the picked-up pixels bigger than the area.
      const expand = surface.getBrushOption("expand");
      if (expand) surface.setBrushOption("expand", 0);
      surface.penDown(x, y);
      surface.penMove(x + w, y + h);
      surface.penUp(x + w, y + h);
      if (expand) surface.setBrushOption("expand", expand);
      if (!surface.brushHandler.brush.isUsingSlate()) return false;
      this.ui.showSelectionToolbar();
      this.$(this.ui.selectionToolbar).triggerHandler(this.$.Event("optionSelected", { option: "move" }));
      return true;
    }

    // Opens the gallery save dialog on the visible layers inside the area.
    saveRegion({ x, y, w, h }) {
      const { board } = this.room;
      const left = Math.max(0, Math.floor(x)), top = Math.max(0, Math.floor(y));
      const width = Math.min(board.canvasWidth, Math.ceil(x + w)) - left;
      const height = Math.min(board.canvasHeight, Math.ceil(y + h)) - top;
      if (width < 1 || height < 1 || !this.ui.saveDialog) return false;
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext("2d");
      for (let layer = 0; layer < board.nLayers; layer++) {
        if (this.ui.layerIsVisible(layer)) context.drawImage(board.getContext(layer).canvas, left, top, width, height, 0, 0, width, height);
      }
      this.ui.saveDialog.show("custom", [context.getImageData(0, 0, width, height)]);
      return true;
    }

    clearMirrorSelection() {
      const surface = this.room.myself.surface;
      if (surface.getCurrentBrush() === "selection") {
        surface.brushParameter({ action: "cancel" });
        this.ui.selectionToolbar.hide();
      }
      if (window.persistentSelection?.active) window.clearPersistentSelection?.();
    }

    mountSurfaces() {
      if (this.surfaces) return;
      const handler = this.ui.dialogHandler;
      const host = this.workspace.root.ownerDocument;
      this.surfaces = [handler.container[0], handler.confirmationContainer[0], handler.alertManager.container[0]];
      this.surfaceHomes = this.surfaces.map(node => ({ parent: node.parentNode, next: node.nextSibling }));
      for (const node of this.surfaces) {
        node.classList.add("flock-room-shared-dialog-container");
        host.body.append(node);
      }
      // FlockMod opens the brush catalogue in this room's own screen, which sits
      // under the workspace (or in a hidden frame). It is made on first open, so
      // catch it then and open it on the shared page.
      const ui = this.ui;
      if (!Object.getOwnPropertyDescriptor(ui, "brushCatalog")?.set) {
        let catalog = ui.brushCatalog;
        Object.defineProperty(ui, "brushCatalog", {
          configurable: true,
          enumerable: true,
          get: () => catalog,
          set: value => { catalog = value; this.shareCatalog(); }
        });
      }
      this.shareCatalog();
      this.originalContextSurface = this.ui.contextMenu.container;
      this.ui.contextMenu.container = this.$(host.body);
      if (this.slot.frame) {
        // Menus registered on the room document no longer see events on these surfaces.
        this.menuBridge = new AbortController();
        const options = { signal: this.menuBridge.signal };
        const route = event => {
          if (event.type === "contextmenu") event.stopPropagation();
          this.ui.contextMenu.openFromEvent(event);
        };
        for (const surface of [this.ui.sidebar.container[0], ...this.surfaces]) {
          surface.addEventListener("contextmenu", route, options);
          surface.addEventListener("click", route, options);
        }
      }
    }

    shareCatalog() {
      const node = this.ui.brushCatalog?.container?.[0];
      if (!node || !this.surfaces) return;
      node.classList.add("flock-room-shared-catalog");
      const body = this.workspace.root.ownerDocument.body;
      // A catalogue caught as it is made has not been hidden yet. On the page it would count as
      // open, and the click that made it would toggle it shut. FlockMod shows it once it loads.
      if (!node.isConnected) node.style.display = "none";
      if (node.parentNode !== body) body.append(node);
    }

    unmountSurfaces() {
      if (!this.surfaces) return;
      // Detached, the catalogue puts itself back in this room's screen on next open.
      const catalog = this.ui.brushCatalog;
      if (catalog?.container?.[0]) {
        catalog.hide();
        catalog.container[0].classList.remove("flock-room-shared-catalog");
        catalog.container[0].remove();
      }
      this.menuBridge?.abort();
      this.ui.contextMenu.hide();
      this.ui.contextMenu.container = this.originalContextSurface;
      this.surfaces.forEach((node, index) => {
        const { parent, next } = this.surfaceHomes[index];
        node.classList.remove("flock-room-shared-dialog-container");
        parent.insertBefore(node, next?.parentNode === parent ? next : null);
      });
      this.surfaces = null;
      this.surfaceHomes = null;
    }

    attachChatTabs() {
      const title = this.chat.form.find(".dialogTitlebar .dialogTitle > .pull-left")[0];
      if (title && this.chatTabs.previousElementSibling !== title) title.after(this.chatTabs);
    }

    attachUserTabs() {
      if (this.userSections) return;
      const body = this.ui.sidebar?.userList?.container?.[0];
      const table = body?.closest("table");
      if (!table) return;
      this.userTable = table;
      this.userSections = table.ownerDocument.createElement("div");
      this.userSections.className = "flock-room-user-sections";
      this.userSections.hidden = true;
      table.after(this.userSections);
      new MutationObserver(() => this.workspace.renderUserSections()).observe(body, {
        childList: true, subtree: true, attributes: true, characterData: true
      });
    }

    // PM tabs of the other rooms are listed under this room's own, outside the list this chat updates.
    attachPmList() {
      if (this.pmList) return;
      const own = this.chat.content?.[0]?.querySelector(".sidebarElements");
      if (!own) return;
      this.pmList = element("div", "flock-room-pm-list");
      this.pmList.hidden = true;
      own.after(this.pmList);
      new MutationObserver(() => this.workspace.schedulePmLists()).observe(own, {
        childList: true, subtree: true, attributes: true, characterData: true
      });
    }

    ownsInput(target) {
      return this.workspace.root.contains(target) || this.workspace.boards.contains(target);
    }

    hasOverlay() {
      return this.ui.dialogHandler.hasActiveDialog() || this.ui.dialogHandler.confirmationContainer.children().length > 0;
    }

    chatRect() {
      const handler = this.ui.dialogHandler;
      if (!this.chat.active || handler.activeDialog !== this.chat || handler.confirmationContainer.children().length) return null;
      return this.chat.form[0].getBoundingClientRect();
    }

    menuRect() {
      return this.ui.contextMenu.menu?.[0]?.getBoundingClientRect();
    }

    nativeDrawingRect() {
      const area = this.drawingArea;
      const docked = area.classList.contains("flock-room-drawing-docked");
      if (docked) area.classList.remove("flock-room-drawing-docked");
      const rect = area.getBoundingClientRect();
      if (docked) area.classList.add("flock-room-drawing-docked");
      return rect;
    }

    setView(view) {
      const previous = this.view;
      if (!previous && !view) return;
      this.view = view;
      const changedSize = !previous || !view ||
        previous.board.width !== view.board.width || previous.board.height !== view.board.height;
      const moved = changedSize || previous.board.left !== view.board.left || previous.board.top !== view.board.top;
      this.chatTabs.hidden = !view;
      this.drawingArea.classList.toggle("flock-room-drawing-docked", Boolean(view));
      this.place(this.drawingArea, view?.board || null);
      if (changedSize) window.dispatchEvent(new Event("resize"));
      else if (moved) this.ui.updateViewLimits();
    }

    place(node, rect) {
      const coords = { left: rect?.left, top: rect?.top, width: rect?.width, height: rect?.height };
      for (const [attr, value] of Object.entries(coords)) {
        if (rect) node.style.setProperty("--flock-room-" + attr, value + "px");
        else node.style.removeProperty("--flock-room-" + attr);
      }
    }

    stop() {
      stopClient(this);
    }

    leavePrimary() {
      this.connection.actionTarget = "SHOWROOMS";
      this.ui.leaveRoomAndReset(true);
    }
  }

  if (mirrorFrame) {
    window.attachFlockRoomWorkspace = (...args) => owner.mirror.attach(window, ...args);
  } else if (window === window.top || owner) {
    window.attachFlockRoomWorkspace = (...args) => new RoomClient(...args);
  }
})();
