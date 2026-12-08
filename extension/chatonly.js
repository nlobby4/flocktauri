// Chat-only mode (FlockChat, and the FlockBridge bots).
// Runs right after flockmod.js, before UI and room exist, and swaps FlockMod's
// board classes for empty stand-ins, so no board, layer, user slate, cursor or
// brush engine is ever built:
//  - Board, Layer, PenSurface and Cursor keep their method names, but every
//    method does nothing. They hold only the plain values other code reads
//    (sizes, empty layer list, a user's colour, brush name, upload mode).
//  - Other users' strokes are not queued or replayed; only what the user list
//    shows (brush, colour, "drew recently", status) is applied.
//  - Image uploads and board transfers are dropped at the socket.
//  - No first sync: the client never asks anyone for the board, the same end
//    state as "Skip sync". FlockMod already tells the server it has no board
//    and answers board requests with NOBOARD, so nothing new is sent.
// Chat, the user list, PMs and the socket protocol are FlockMod's own code.
(function () {
  "use strict";
  if (window.__chatOnly) return;
  window.__chatOnly = true;

  // Anything that still trips over the missing board shows up here.
  window.__chatOnlyErrors = [];
  window.addEventListener("error", (e) => {
    if (window.__chatOnlyErrors.length < 50) window.__chatOnlyErrors.push(String(e.message) + " @" + e.lineno);
  });

  // Safety net: any big canvas something still makes is created 1x1.
  const BIG = 400;
  const clamp = (v) => (Number(v) > BIG ? 1 : v);
  const nativeSetAttribute = Element.prototype.setAttribute;
  Element.prototype.setAttribute = function (name, value) {
    if (this instanceof HTMLCanvasElement && (name === "width" || name === "height")) value = clamp(value);
    return nativeSetAttribute.call(this, name, value);
  };
  for (const prop of ["width", "height"]) {
    const desc = Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype, prop);
    Object.defineProperty(HTMLCanvasElement.prototype, prop, {
      get: desc.get,
      set(v) { desc.set.call(this, clamp(v)); },
      configurable: true,
      enumerable: desc.enumerable
    });
  }

  if (typeof Board === "undefined" || typeof PenSurface === "undefined" || typeof UserInterface === "undefined") {
    console.warn("[chatonly] FlockMod classes not found; chat-only patches not applied");
    return;
  }

  // A constructor with the same method names as `Orig`, all doing nothing.
  // `init` sets the fields and the few methods that must answer something.
  // Methods the real class only adds in its constructor still answer, as no-ops.
  function standIn(Orig, init) {
    function StandIn(...args) {
      init.apply(this, args);
      return new Proxy(this, {
        get(t, k) {
          if (k in t) return t[k];
          if (typeof k === "symbol" || PROBES.has(k) || String(k).startsWith("jQuery")) return undefined;
          return NOOP;
        }
      });
    }
    for (let p = Orig.prototype; p && p !== Object.prototype; p = Object.getPrototypeOf(p)) {
      for (const k of Object.getOwnPropertyNames(p)) {
        if (k === "constructor" || k in StandIn.prototype) continue;
        const d = Object.getOwnPropertyDescriptor(p, k);
        if (typeof d.value === "function") StandIn.prototype[k] = function () {};
      }
    }
    // Keep static members (such as PenSurface.chooseSlateMemory) that the client's startup calls.
    for (const k of Object.getOwnPropertyNames(Orig)) {
      if (["length", "name", "prototype", "caller", "arguments"].includes(k)) continue;
      Object.defineProperty(StandIn, k, Object.getOwnPropertyDescriptor(Orig, k));
    }
    return StandIn;
  }
  const trigger = (obj, ev) => { try { $(obj).triggerHandler(ev.getEvent()); } catch (e) {} };

  // An empty object for UI parts that are never built: every property is
  // another empty object and every call returns one, so code that pokes at
  // them keeps running. Keys jQuery and promises probe for read as undefined,
  // so $(x).on(...) treats it as a plain object.
  const NOOP = function () {};
  const PROBES = new Set(["nodeType", "jquery", "then", "window", "document", "ownerDocument", "toJSON", "prototype", "valueOf", "toString"]);
  function inert() {
    const kids = {};
    const target = function () {};
    return new Proxy(target, {
      get(t, k) {
        if (k in kids) return kids[k];
        if (Object.prototype.hasOwnProperty.call(t, k) && k !== "prototype") return t[k];
        if (typeof k === "symbol" || PROBES.has(k)) return undefined;
        if (k === "length") return 0;
        return (kids[k] = inert());
      },
      set(t, k, v) { kids[k] = v; return true; },
      has(t, k) { return k in kids; },
      apply() { return inert(); },
      construct() { return inert(); }
    });
  }

  // Drawing dialogs are never built. Chat, login, settings, PMs, friends,
  // profiles, room manager, reports and the rest stay real.
  const NO_DIALOGS = new Set(["undo", "save", "upload", "brushdesigner", "brushgallery", "brusheditor", "tipgallery", "color", "animation", "imageviewer", "sync", "galleryimage", "usergallery"]);
  // Drawing widgets are never built either: tool bar, tool options, colour
  // wheel and box, presets, layers, animation, picture-in-picture, the tablet
  // menu, the selection toolbar and the zoom/colour bottom bar.
  for (const name of ["Toolbar", "ToolOptions", "ColorWheel", "ColorBox", "PresetGrid", "LayerPreview", "AnimationOptions", "PIP", "RadialMenu", "FloatingToolbar", "Bottombar", "SelectionTool", "BrushHandler"]) {
    try { if (typeof eval(name) === "function") eval(name + " = function () { return inert(); }"); } catch (e) {}
  }
  // Only the user list gets a sidebar panel.
  const NativeSidebarContainer = SidebarContainer;
  SidebarContainer = function (name, ...rest) {
    if (name !== "UserList") return inert();
    return new NativeSidebarContainer(name, ...rest);
  };
  SidebarContainer.prototype = NativeSidebarContainer.prototype;

  const nativeCreateDialog = DialogHandler.prototype.createDialog;
  DialogHandler.prototype.createDialog = function (name, ...rest) {
    if (NO_DIALOGS.has(name)) return inert();
    return nativeCreateDialog.call(this, name, ...rest);
  };

  Cursor = standIn(Cursor, function (surface) {
    this.surface = surface;
    this.x = 0;
    this.y = 0;
  });

  Layer = standIn(Layer, function (index, width, height) {
    this.index = index;
    this.width = width;
    this.height = height;
    this.locked = false;
    this.visible = true;
  });

  Board = standIn(Board, function (container, width, height, nLayers, backgroundColor) {
    this.canvasWidth = width;
    this.canvasHeight = height;
    this.nLayers = 0;
    this.layers = [];
    this.scale = 1;
    this.rotation = 0;
    this.backgroundColor = backgroundColor;
    this.displayBackgroundColor = backgroundColor;
    this.transferHistory = [];
    this.undoStack = [];
    this.redoStack = [];
    this.undoneStrokes = [];
    this.strokeCommitQueue = [];
    this.maxUndoSteps = 0;
    this.maxTransferHistory = 0;
    this.minZoom = 1;
    this.maxZoom = 1;
    this.currentStrokeId = 0;
    this.isProcessingCommit = false;
    this._replayInProgress = false;
    this._forceFlipX = false;
    this.onionSkin = false;
    for (const k of ["strokeToTransferMap", "_strokeToTransferMap", "_imageStrokeTransferMap", "transferToStrokeMap", "strokeIdMap", "surfaceStrokeMap"]) this[k] = new Map();
    this.canvasContainer = $("<div></div>");
    this.cursorContainer = $("<div></div>");
    this.offset = () => ({ left: 0, top: 0 });
    this.getAllLayers = () => [];
    this.getTransferHistory = () => [];
    this.listTransfers = () => [];
  });

  PenSurface = standIn(PenSurface, function (isMyself = false) {
    this.isMyself = isMyself;
    this.user = null;
    // colour-literals-allowed: begin (the guest pen starts with black ink, like FlockMod)
    this.drawColor = "#000000";
    // colour-literals-allowed: end
    this.currentLayer = 0;
    this.penPressed = false;
    this.uploadMode = false;
    this.modifiersDown = [];
    this.maxSize = 140;
    this.strokes = [];
    this.strokeCount = 0;
    this.stepFrom = null;
    this.slate = null;
    this.cursor = new Cursor(this);
    const noop = () => {};
    this.brushHandler = {
      currentBrush: "pen",
      brushes: {},
      brush: { drawingTool: false, showPen: false, colorChange: noop, colorChanged: noop, brushStart: noop, brushStop: noop, getOption: noop, setOption: noop }
    };
  });
  Object.assign(PenSurface.prototype, {
    getCurrentBrush() { return this.brushHandler.currentBrush; },
    setBrush(brush) {
      if (brush && brush !== this.brushHandler.currentBrush) {
        this.brushHandler.currentBrush = brush;
        trigger(this, new brushChangedEvent(brush));
      }
    },
    setColor(color) {
      if (typeof color === "string" && color !== this.drawColor && !color.toUpperCase().includes("NAN")) {
        this.drawColor = color;
        trigger(this, new colorChangedEvent(color));
      }
    },
    setUploadMode(status) {
      if (this.uploadMode !== status) {
        this.uploadMode = status;
        trigger(this, new uploadModeChangedEvent(status));
      }
    },
    getBrushOptions() { return {}; },
    getBrushesOptions() { return {}; },
    isBrushOptionReadOnly() { return false; },
    hasBrushOption() { return false; },
    getBrushShowPen() { return false; },
    getBrushDrawingTool() { return false; }
  });

  // ---- strokes: keep what the user list shows, drop the drawing -------------
  FrameBuffer.prototype.pushNetCode = function (item) {
    const user = this.user, surface = user.surface;
    try {
      switch (item.action) {
        case "Pd":
          user.lastDrawTime = Date.now();
          user.updateDrawingActivity();
          break;
        case "Cch": surface.setColor(item.color); break;
        case "Bch": surface.setBrush(item.brush); break;
        case "Upm": surface.setUploadMode(item.status); break;
        case "Sch": user.changeStatus(item.status); break;
        case "Ich": user.changeInactive(item.status); break;
        case "Dch": user.changeInputDevice(item.inputDevice); break;
      }
    } catch (e) {}
  };
  FrameBuffer.prototype.setDeferDrawing = function () { this.deferDrawing = false; this.deferredBuffer = []; };

  // DIRECT SYNC carries a user's live brush state for replay; keep the parts the
  // user list shows.
  if (typeof CmdDIRECT !== "undefined") {
    CmdDIRECT.prototype.handleSync = function (event) {
      const user = this.getUserInRoom(event.from);
      if (!user) return;
      user.status = event.status;
      user.inactive = event.inactive;
      user.surface.setBrush(event.brush);
      user.surface.setColor(event.color);
    };
  }

  // ---- drop board data at the socket ----------------------------------------
  // Image uploads (IMG) and board transfers (DIRECT PARTIAL/PARTIALNEXT) are
  // only ever pixels for the board, so they are dropped before receive() starts
  // its transfer tracking. Each frame is decoded once here; the result is
  // handed to receive() so it isn't decoded twice. BC (strokes) still goes
  // through: the user list reads brush, colour and drawing activity from it.
  const DROP_DIRECT = new Set(["PARTIAL", "PARTIALNEXT"]);
  window.__chatOnlyDropped = 0;
  // The Mirror guest uploads selection pixels itself, so the server's
  // acknowledgments for its own uploads must still reach the sender.
  const ownUploadAck = details => details.command === "DIRECT" && details.action === "PARTIALNEXT" &&
    typeof room !== "undefined" && room?.transfers?.some(transfer => transfer.sending &&
      transfer.matches(details.targettype, details.from, details.ttype, details.timestamp));
  if (typeof Socket !== "undefined") {
    const nativeReceive = Socket.prototype.receive;
    const nativeDecode = Socket.prototype.decode;
    let pending = null;
    Socket.prototype.decode = function (message, encryption) {
      if (pending && pending.message === message && pending.encryption === encryption) {
        const details = pending.details;
        pending = null;
        return details;
      }
      return nativeDecode.call(this, message, encryption);
    };
    Socket.prototype.receive = function (event) {
      const details = nativeDecode.call(this, event.data, this.encryption);
      if (details && (details.command === "IMG" || (details.command === "DIRECT" && DROP_DIRECT.has(details.action))) &&
          !ownUploadAck(details)) {
        window.__chatOnlyDropped++;
        return;
      }
      if (details) pending = { message: event.data, encryption: this.encryption, details };
      try {
        return nativeReceive.call(this, event);
      } finally {
        pending = null;
      }
    };
  }
  // BATCH frames hand their items straight to the handlers, past receive(), so
  // the handlers drop the same frames.
  const dropped = function () { window.__chatOnlyDropped++; };
  if (typeof CmdIMG !== "undefined") CmdIMG.prototype.execute = dropped;
  if (typeof CmdDIRECT !== "undefined") {
    const handlePartialNext = CmdDIRECT.prototype.handlePartialNext;
    CmdDIRECT.prototype.handlePartial = dropped;
    CmdDIRECT.prototype.handlePartialNext = function (event) {
      if (ownUploadAck({ command: "DIRECT", action: "PARTIALNEXT", ...event })) return handlePartialNext.call(this, event);
      dropped();
    };
  }

  // ---- no first sync --------------------------------------------------------
  // A chat-only client never has an authoritative board, including after
  // an empty-room join or quick reconnect.
  const declareSyncState = UserInterface.prototype.declareSyncState;
  UserInterface.prototype.hasBoard = function () { return false; };
  UserInterface.prototype.declareSyncState = function () {
    return declareSyncState.call(this, false);
  };
  UserInterface.prototype.setBoardAuthoritative = function () {
    this.boardRoom = null;
    this.declareSyncState(false);
  };
  const skipSync = function (order) {
    this.firstSyncOrder = Array.isArray(order) ? order : [];
    this.firstSyncEnabled = false;
    this.firstSyncUser = null;
    if (typeof room !== "undefined" && room) room.loading = false;
    try { this.showScreen(); } catch (e) {}
  };
  UserInterface.prototype.recommendedSyncDefault = skipSync;
  UserInterface.prototype.recommendedSyncModified = skipSync;
  UserInterface.prototype.recommendedSync = skipSync;
  UserInterface.prototype.syncBoard = function () {};
})();
