(function () {
  const TOOL_ACTIONS = new Set(["Cch", "Bch", "Bop", "La", "Mfd", "Mfu"]);
  const SHAPES = new Set(["rect", "ellipse", "line"]);
  const SHAPE_OPTIONS = new Set(["snap", "aspectratio", "fill"]);
  const SKIPPED_BRUSHES = new Set(["selection", "drag", "rotate", "picker", "text"]);
  const PEN_ACTIONS = new Set(["Pd", "Pm", "Pu"]);
  const SELECTION_OPTIONS = new Set(["selectiontype", "selectionmode", "expand", "multilayer", "allowedlayers"]);
  const SELECTION_EDITS = new Set(["fill", "clear", "move", "clone"]);
  const bc = (action, fields) => ({ command: "BC", action, ...fields });
  const option = (name, value) => bc("Bop", { option: name, value });

  function freshSelection(options = {}) {
    return {
      options: { selectiontype: false, selectionmode: false, expand: 0, multilayer: false, allowedlayers: [], ...options },
      clicks: [], start: null, end: null, moved: false, ended: false
    };
  }

  // Native expansion: a rectangle grows outward from its drag direction and a
  // lasso scales each vertex away from the vertex centroid.
  function expandRect(start, end, expand) {
    if (!expand) return [start, end];
    const sx = end.x >= start.x ? 1 : -1;
    const sy = end.y >= start.y ? 1 : -1;
    const a = { x: start.x - sx * expand, y: start.y - sy * expand };
    const b = { x: end.x + sx * expand, y: end.y + sy * expand };
    if ((b.x - a.x) * sx < 0) a.x = b.x = (start.x + end.x) / 2;
    if ((b.y - a.y) * sy < 0) a.y = b.y = (start.y + end.y) / 2;
    return [a, b];
  }

  function expandLasso(clicks, expand) {
    if (!expand || !clicks.length) return clicks;
    const cx = clicks.reduce((sum, point) => sum + point.x, 0) / clicks.length;
    const cy = clicks.reduce((sum, point) => sum + point.y, 0) / clicks.length;
    return clicks.map(point => {
      const dx = point.x - cx;
      const dy = point.y - cy;
      const distance = Math.hypot(dx, dy);
      if (!distance) return point;
      const scale = (distance + expand) / distance;
      return { x: cx + dx * scale, y: cy + dy * scale };
    });
  }

  // FlockMod crops a moved selection to its rounded bounds.
  function selectionBounds(points) {
    const xs = points.map(point => point.x);
    const ys = points.map(point => point.y);
    const x = Math.round(Math.min(...xs));
    const y = Math.round(Math.min(...ys));
    return { x, y, w: Math.round(Math.max(...xs)) - x, h: Math.round(Math.max(...ys)) - y };
  }

  const turn = angle => (angle % 360 + 360) % 360;

  // A direction in board degrees (y down) as seen in the mirror.
  function reflectAngle(angle, mode) {
    return turn(mode === "both" ? angle + 180 : mode === "x" ? 180 - angle : mode === "y" ? -angle : angle);
  }

  // A turn added to a direction, as seen in the mirror.
  function reflectTurn(angle, mode) {
    return turn(mode === "x" || mode === "y" ? -angle : angle);
  }

  // Custom brush tip directions that come from the stroke or the pen pose,
  // which the guest already gets mirrored. The tip angle is added to them.
  const POSED_DIRECTIONS = new Set(["stroke", "initial", "tilt", "twist"]);

  function transformPoint(point, area, mode = "x", offset = { x: 0, y: 0 }) {
    const x = mode === "x" || mode === "both" ? 2 * area.x + area.w - point.x : point.x;
    const y = mode === "y" || mode === "both" ? 2 * area.y + area.h - point.y : point.y;
    return { x: x + (offset.x ?? 0), y: y + (offset.y ?? 0) };
  }

  function isPoint(point) {
    return Number.isFinite(point?.x) && Number.isFinite(point?.y);
  }

  function isInside(point, area) {
    return area && point.x >= area.x && point.x <= area.x + area.w &&
      point.y >= area.y && point.y <= area.y + area.h;
  }

  function inputBounds(area, mode, offset) {
    if (!offset?.x && !offset?.y) return area;
    // Flip is its own inverse. Undo the translation first to get the source
    // coordinates whose reflected points will still fit inside the area.
    const x = area.x - (offset.x ?? 0);
    const y = area.y - (offset.y ?? 0);
    const first = transformPoint({ x, y }, area, mode);
    const last = transformPoint({ x: x + area.w, y: y + area.h }, area, mode);
    const left = Math.max(area.x, Math.min(first.x, last.x));
    const top = Math.max(area.y, Math.min(first.y, last.y));
    const right = Math.min(area.x + area.w, Math.max(first.x, last.x));
    const bottom = Math.min(area.y + area.h, Math.max(first.y, last.y));
    return right > left && bottom > top ? { x: left, y: top, w: right - left, h: bottom - top } : null;
  }

  function samePoint(a, b) {
    return a.x === b.x && a.y === b.y;
  }

  function clampPoint(point, area) {
    return {
      x: Math.max(area.x, Math.min(area.x + area.w, point.x)),
      y: Math.max(area.y, Math.min(area.y + area.h, point.y))
    };
  }

  function clipSegment(start, end, area) {
    if (!area) return null;
    let entry = 0;
    let exit = 1;
    for (const [axis, length] of [["x", "w"], ["y", "h"]]) {
      const delta = end[axis] - start[axis];
      const min = area[axis];
      const max = min + area[length];
      if (delta === 0) {
        if (start[axis] < min || start[axis] > max) return null;
        continue;
      }
      const a = (min - start[axis]) / delta;
      const b = (max - start[axis]) / delta;
      entry = Math.max(entry, Math.min(a, b));
      exit = Math.min(exit, Math.max(a, b));
      if (entry > exit) return null;
    }
    const pointAt = t => {
      const point = clampPoint({
        x: start.x + (end.x - start.x) * t,
        y: start.y + (end.y - start.y) * t
      }, area);
      // 13.5.12 per-point pressure: an edge point gets the pressure between its neighbours.
      if (Number.isFinite(start.p) && Number.isFinite(end.p)) point.p = start.p + (end.p - start.p) * t;
      return point;
    };
    return [entry === 0 ? start : pointAt(entry), exit === 1 ? end : pointAt(exit)];
  }

  function clipBox(start, end, area) {
    if (!area) return null;
    const min = { x: Math.min(start.x, end.x), y: Math.min(start.y, end.y) };
    const max = { x: Math.max(start.x, end.x), y: Math.max(start.y, end.y) };
    if (max.x < area.x || max.y < area.y || min.x > area.x + area.w || min.y > area.y + area.h) return null;
    return [clampPoint(start, area), clampPoint(end, area)];
  }

  function clipPolygon(points, area) {
    if (!area || points.length < 3 || !points.every(isPoint)) return [];
    let clipped = points;
    // Clipping against the four half-planes preserves the winding of a
    // lasso, including components connected along the rectangle's boundary.
    for (const [axis, other, edge, direction] of [
      ["x", "y", area.x, 1], ["x", "y", area.x + area.w, -1],
      ["y", "x", area.y, 1], ["y", "x", area.y + area.h, -1]
    ]) {
      let previous = clipped.at(-1);
      const next = [];
      for (const point of clipped) {
        const inside = (point[axis] - edge) * direction >= 0;
        const wasInside = (previous[axis] - edge) * direction >= 0;
        if (inside !== wasInside) {
          const t = (edge - previous[axis]) / (point[axis] - previous[axis]);
          next.push({ [axis]: edge, [other]: previous[other] + t * (point[other] - previous[other]) });
        }
        if (inside) next.push(point);
        previous = point;
      }
      clipped = next;
      if (clipped.length < 3) return [];
    }
    const distinct = clipped.filter((point, index) => !samePoint(point, clipped.at(index - 1)));
    const [origin, second] = distinct;
    // A selection touching the cutoff along just an edge has no fill area.
    if (distinct.length < 3 || !distinct.slice(2).some(point =>
      (second.x - origin.x) * (point.y - origin.y) !== (second.y - origin.y) * (point.x - origin.x))) return [];
    return distinct;
  }

  function selectionPackets(points, action, layers, area, mode = "x", offset) {
    if (action !== "fill" && action !== "clear") return [];
    const selectedLayers = [...new Set(layers)].filter(layer => Number.isInteger(layer) && layer >= 0);
    if (!selectedLayers.length) return [];
    const vertices = clipPolygon(points, inputBounds(area, mode, offset));
    if (!vertices.length) return [];
    const polygon = vertices.map(point => transformPoint(point, area, mode, offset));
    const multilayer = selectedLayers.length > 1;
    return [
      bc("Bch", { brush: "selection" }),
      option("selectionmode", false), option("selectiontype", true), option("expand", 0),
      option("multilayer", multilayer),
      multilayer ? option("allowedlayers", selectedLayers) : bc("La", { layer: selectedLayers[0] }),
      bc("Pd", polygon[0]),
      ...polygon.slice(1, -1).map(point => bc("Pm", point)),
      bc("Pu", polygon.at(-1)),
      bc("Brp", { brush: "selection", parameters: { action } })
    ];
  }

  function shapeEndpoint(brush, options, start, end) {
    const dx = end.x - start.x;
    const dy = end.y - start.y;
    if (brush === "line" && options.snap) {
      const step = Math.PI / 4;
      const angle = Math.ceil(Math.atan2(dy, dx) / step - 0.5) * step;
      const distance = Math.hypot(dx, dy);
      return { x: start.x + distance * Math.cos(angle), y: start.y + distance * Math.sin(angle) };
    }
    if (brush !== "line" && options.aspectratio) {
      const size = Math.min(Math.abs(dx), Math.abs(dy));
      return { x: start.x + Math.sign(dx) * size, y: start.y + Math.sign(dy) * size };
    }
    return end;
  }

  class StrokeRelay {
    // `ownStrokes`: the stream is your own, whose Cancel and Delete the caller
    // reports explicitly. A chosen user's are only seen through their pixels.
    constructor(area, mode = "x", offset, { wholeBoard = false, ownStrokes = true } = {}) {
      this.area = { ...area };
      this.mode = mode;
      this.offset = offset;
      this.wholeBoard = wholeBoard;
      this.ownStrokes = ownStrokes;
      this.brush = "pen";
      this.shapeOptions = { rect: {}, ellipse: {}, line: {} };
      this.layer = null;
      this.uploading = false;
      this.previous = null;
      this.tip = null;
      this.textEnabled = false;
      this.textKeys = [];
      this.color = null;
      // 13.5.12 pen pose (tilt lean, tilt angle, twist), sent on Pd and on
      // Pm when it changes. The custom brush's tilt options read it.
      this.pose = null;
      this.sentPose = null;
      // The custom brush's tip angle and direction, as you set them.
      this.tipAngle = null;
      this.tipDirection = "random";
      this.selection = freshSelection();
      // A move or clone waits for its pixels: see takeEdit.
      this.pendingEdit = null;
    }

    point(point) {
      return transformPoint(point, this.area, this.mode, this.offset);
    }

    pen(action, point) {
      const packet = { command: "BC", action, ...this.point(point) };
      if (Number.isFinite(point.p)) packet.p = point.p;
      if (action === "Pd") this.sentPose = null;
      if (action !== "Pu") this.addPose(packet);
      return packet;
    }

    // The custom brush's tip angle on the guest, so its dabs turn the way the
    // mirror turns yours. On its own the angle is a direction; added to the
    // stroke's direction or the pen's tilt (both already mirrored) it is a turn.
    anglePacket() {
      if (this.tipAngle === null) return null;
      const value = POSED_DIRECTIONS.has(this.tipDirection)
        ? reflectTurn(this.tipAngle, this.mode) : reflectAngle(this.tipAngle, this.mode);
      return option("angle", value);
    }

    // Like FlockMod's NetworkCode.addPose: a Pd without a pose clears the
    // guest's, a Pm only carries it when it changed. Angles are mirrored.
    addPose(packet) {
      const pose = this.pose;
      const key = pose ? `${pose.l}|${pose.a}|${pose.w}` : null;
      if (!pose || key === this.sentPose) return;
      packet.tl = pose.l;
      if (pose.a !== null) packet.ta = reflectAngle(pose.a, this.mode);
      if (pose.w !== null) packet.tw = reflectAngle(pose.w, this.mode);
      this.sentPose = key;
    }

    trackPose(packet) {
      const angle = value => Number.isFinite(value) ? value : null;
      if (Number.isFinite(packet.tl)) this.pose = { l: packet.tl, a: angle(packet.ta), w: angle(packet.tw) };
      else if (packet.action === "Pd") this.pose = null;
    }

    reset() {
      const packets = this.tip ? [this.pen("Pu", this.tip)] : [];
      this.previous = this.tip = null;
      this.textKeys = [];
      return packets;
    }

    cancel() {
      const packets = this.tip ? [{ command: "BC", action: "Pcl" }] : [];
      this.previous = this.tip = null;
      this.textKeys = [];
      return packets;
    }

    // `resolved` is the selection FlockMod resolved for this Brp, when the
    // caller could read it. It overrides the one rebuilt from the stream.
    relay(message, resolved = null) {
      if (message?.command !== "BC") return [];
      const { from, time, ...packet } = message;
      const { action } = packet;

      if (action === "Upm") {
        this.uploading = Boolean(packet.status);
        return this.reset();
      }
      if (TOOL_ACTIONS.has(action)) {
        let closing = [];
        if (action === "Bch" && packet.brush !== this.brush) {
          closing = this.reset();
          this.textEnabled = false;
          if (this.brush === "selection") this.selection = freshSelection(this.selection.options);
          this.brush = packet.brush;
        } else if (action === "Cch") {
          this.color = packet.color;
        } else if (action === "Bop" && this.brush === "selection" && SELECTION_OPTIONS.has(packet.option)) {
          this.selection.options[packet.option] = packet.option === "allowedlayers" && Array.isArray(packet.value)
            ? [...packet.value] : packet.value;
          if (packet.option === "selectiontype" || packet.option === "selectionmode") {
            this.selection = freshSelection(this.selection.options);
          }
        } else if (action === "La" && packet.layer !== this.layer) {
          closing = this.reset();
          this.layer = packet.layer;
        } else if (action === "Bop" && SHAPES.has(this.brush) && SHAPE_OPTIONS.has(packet.option)) {
          this.shapeOptions[this.brush][packet.option] = packet.value;
        } else if (action === "Bop" && packet.option === "angle" && Number.isFinite(Number(packet.value))) {
          this.tipAngle = Number(packet.value);
          return [...closing, this.anglePacket()];
        } else if (action === "Bop" && packet.option === "direction") {
          const before = this.anglePacket();
          this.tipDirection = packet.value;
          const after = this.anglePacket();
          return [...closing, packet, ...(before && after.value !== before.value ? [after] : [])];
        }
        return [...closing, packet];
      }
      if (action === "Pcl") {
        if (this.brush === "selection") this.selection = freshSelection(this.selection.options);
        return this.cancel();
      }
      if (action === "Sic") return this.silhouette(packet);
      if (action === "Pd" || action === "Pm") this.trackPose(packet);
      if (action === "Brp" && (packet.brush ?? this.brush) === "selection") {
        return this.selectionAction(packet.parameters?.action, resolved);
      }
      if (this.uploading) return [];
      const bounds = inputBounds(this.area, this.mode, this.offset);
      if (action === "Brp") return this.brushParameter(packet, bounds);
      if (this.brush === "selection" && PEN_ACTIONS.has(action) && isPoint(packet)) {
        this.trackSelection(action, packet);
        return [];
      }
      // A chosen user's move uploads as soon as it is confirmed. If they start
      // drawing first, the move was put back and its upload, if any, is late.
      if (action === "Pd" && !this.ownStrokes && this.pendingEdit && this.pendingEdit.timestamp === undefined) {
        this.pendingEdit = null;
      }
      if (!PEN_ACTIONS.has(action) || !isPoint(packet) || SKIPPED_BRUSHES.has(this.brush)) return [];
      if (this.brush === "fill") {
        // A raw bucket fill has no mask. Only replay it for the entire board.
        if (!this.wholeBoard || action !== "Pu" || !isInside(packet, bounds)) return [];
        return [this.pen("Pd", packet), this.pen("Pu", packet)];
      }
      if (SHAPES.has(this.brush)) return this.shape(action, packet, bounds);
      return this.stroke(action, packet, bounds);
    }

    trackSelection(action, point) {
      const selection = this.selection;
      const lasso = selection.options.selectiontype && !selection.options.selectionmode;
      if (action === "Pd") {
        this.selection = freshSelection(selection.options);
        if (lasso) this.selection.clicks.push({ x: point.x, y: point.y });
        else this.selection.start = { x: point.x, y: point.y };
        return;
      }
      if (selection.ended || (!selection.start && !selection.clicks.length)) return;
      if (action === "Pm") {
        selection.moved = true;
        if (lasso) selection.clicks.push({ x: point.x, y: point.y });
        else selection.end = { x: point.x, y: point.y };
        return;
      }
      selection.ended = true;
      // FlockMod drops a selection that was clicked without dragging.
      if (!selection.moved) {
        this.selection = freshSelection(selection.options);
        return;
      }
      if (lasso) selection.clicks.push({ x: point.x, y: point.y }, { ...selection.clicks[0] });
      else selection.end = { x: point.x, y: point.y };
    }

    // The selection a remote viewer rebuilds from the same stream. A magic
    // lasso depends on the viewer's own pixels, so it can't be rebuilt here.
    trackedSelection() {
      const { options, clicks, start, end, ended } = this.selection;
      if (!ended || options.selectionmode) return null;
      let points;
      if (options.selectiontype) {
        if (clicks.length < 3) return null;
        points = expandLasso(clicks, options.expand);
      } else {
        if (!start || !end) return null;
        const [a, b] = expandRect(start, end, options.expand);
        points = [a, { x: b.x, y: a.y }, b, { x: a.x, y: b.y }];
      }
      const layers = options.multilayer ? options.allowedlayers : [this.layer ?? 0];
      return { points, layers };
    }

    selectionAction(action, resolved) {
      const selection = resolved?.points?.length ? resolved : this.trackedSelection();
      // FlockMod drops the selection after any selection action.
      this.selection = freshSelection(this.selection.options);
      if (!SELECTION_EDITS.has(action) || !selection) return [];
      if (action === "move" || action === "clone") {
        this.pendingEdit = {
          action, time: Date.now(), points: selection.points.map(point => ({ x: point.x, y: point.y })),
          layers: [...selection.layers], bounds: selectionBounds(selection.points)
        };
        return [];
      }
      return this.selectionEdit(selection.points, action, selection.layers);
    }

    // Replays a synthetic selection edit on the guest, then restores its tool.
    // A stroke being mirrored at the time is lifted for the edit and put
    // down again at its tip afterwards, so it carries on.
    selectionEdit(points, action, layers) {
      const packets = selectionPackets(points, action, layers, this.area, this.mode, this.offset);
      if (!packets.length) return [];
      const { tip, previous } = this;
      const restore = [bc("Bch", { brush: this.brush })];
      if (Number.isInteger(this.layer)) restore.push(bc("La", { layer: this.layer }));
      const lifted = this.reset();
      if (tip && previous) {
        this.tip = tip;
        this.previous = previous;
        restore.push(this.pen("Pd", tip));
      }
      return [...lifted, ...packets, ...restore];
    }

    // The first part of a selection upload claims the pending move or clone,
    // so a later upload can't be paired with it.
    claimEdit(timestamp) {
      const edit = this.pendingEdit;
      if (!edit) return;
      if (edit.timestamp === undefined) edit.timestamp = timestamp;
    }

    // Consumes the pending move or clone for a completed selection transfer.
    // For your own strokes only an explicit Cancel cancels, so a Flip or a
    // clone confirmed in place is still mirrored. A chosen user's pixels put
    // back exactly where they started are a canceled move. A chosen user's
    // Delete after a move isn't seen at all, so it isn't mirrored.
    takeEdit(transfer, { canceled = false } = {}) {
      const none = () => [];
      const paste = { action: "paste", clear: none, canceled: false };
      const edit = this.pendingEdit;
      if (!edit) return paste;
      // Claimed by another upload: this one is a plain paste.
      if (edit.timestamp !== undefined && transfer.timestamp !== undefined && edit.timestamp !== transfer.timestamp) return paste;
      this.pendingEdit = null;
      const { x, y, w, h } = edit.bounds;
      const inPlace = !this.ownStrokes && transfer.layers.every(layer => !layer.rotation &&
        Math.abs(layer.x - x) < 0.5 && Math.abs(layer.y - y) < 0.5 &&
        Math.abs(layer.width - w) < 0.5 && Math.abs(layer.height - h) < 0.5);
      if (canceled || edit.canceled || inPlace) return { action: edit.action, clear: none, canceled: true };
      // Built when it is sent, so it restores the guest's tool as of then.
      return {
        action: edit.action, canceled: false,
        clear: edit.action === "move" ? () => this.selectionEdit(edit.points, "clear", edit.layers) : none
      };
    }

    // A move confirmed with Delete leaves only its origin clear.
    takeDeletedMove() {
      const edit = this.pendingEdit;
      this.pendingEdit = null;
      return edit?.action === "move" ? this.selectionEdit(edit.points, "clear", edit.layers) : [];
    }

    brushParameter(packet, bounds) {
      const { brush, parameters } = packet;
      if (!bounds || SKIPPED_BRUSHES.has(brush)) return [];
      if (isPoint(parameters)) {
        if (!isInside(parameters, bounds)) return [];
        return [{ ...packet, parameters: { ...parameters, ...this.point(parameters) } }];
      }
      return brush === "blend" ? [] : [packet];
    }

    stroke(action, point, bounds) {
      if (action === "Pd") {
        const packets = this.cancel();
        this.previous = point;
        if (isInside(point, bounds)) {
          this.tip = point;
          packets.push(this.pen("Pd", point));
        }
        return packets;
      }
      if (!this.previous) return [];

      // Leaving the area doesn't lift the guest's pen: it holds at the edge
      // point where the stroke left and runs straight to where it comes back
      // in, so one stroke stays one stroke. Only the real pen up lifts it.
      const segment = clipSegment(this.previous, point, bounds);
      const packets = [];
      if (segment) {
        const [start, end] = segment;
        const entering = !this.tip;
        if (entering) {
          this.tip = start;
          packets.push(this.pen("Pd", start));
        } else if (!samePoint(this.tip, start)) {
          // Coming back in after being outside.
          packets.push(this.pen("Pm", start));
          this.tip = start;
        }
        const exitsArea = !isInside(point, bounds);
        if ((action === "Pm" || entering || exitsArea) && !samePoint(this.tip, end)) packets.push(this.pen("Pm", end));
        this.tip = end;
      }
      if (action === "Pu") {
        if (this.tip) packets.push(this.pen("Pu", this.tip));
        this.previous = this.tip = null;
      } else {
        this.previous = point;
      }
      return packets;
    }

    shape(action, point, bounds) {
      if (action === "Pd") this.previous = point;
      if (action !== "Pu" || !this.previous) return [];
      const start = this.previous;
      this.previous = null;
      const options = this.shapeOptions[this.brush];
      const end = shapeEndpoint(this.brush, options, start, point);
      let segment = [start, end];
      if (this.brush === "line") {
        segment = clipSegment(start, end, bounds);
      } else if (!isInside(start, bounds) || !isInside(end, bounds)) {
        // Clamping a filled rectangle preserves its interior. Clamping an
        // outline adds edges, and clamping an ellipse changes its curvature.
        if (this.brush !== "rect" || !options.fill) return [];
        segment = clipBox(start, end, bounds);
      }
      if (!segment) return [];
      const [anchor, corner] = segment;
      const packets = [this.pen("Pd", anchor), this.pen("Pm", corner), this.pen("Pu", corner)];
      if (options.aspectratio && (!samePoint(start, anchor) || !samePoint(end, corner))) {
        // A clip may leave unequal sides even when the original shape had equal sides.
        return [
          { command: "BC", action: "Bop", option: "aspectratio", value: false },
          ...packets,
          { command: "BC", action: "Bop", option: "aspectratio", value: true }
        ];
      }
      return packets;
    }

    silhouette(packet) {
      const { width, height, rotation } = packet;
      if (!isPoint(packet) || !Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return [];
      const corners = clipBox(packet, { x: packet.x + width, y: packet.y + height }, inputBounds(this.area, this.mode, this.offset));
      if (!corners) return [];
      const [origin, opposite] = corners.map(point => this.point(point));
      const reflected = {
        x: Math.min(origin.x, opposite.x), y: Math.min(origin.y, opposite.y),
        width: Math.abs(opposite.x - origin.x), height: Math.abs(opposite.y - origin.y)
      };
      if (!reflected.width || !reflected.height) return [];
      // FlockMod rotates the silhouette about its center, independently of its top-left position.
      const angle = this.mode === "both" ? rotation + 180 : this.mode === "x" ? 180 - rotation : this.mode === "y" ? -rotation : rotation;
      return [{ ...packet, ...reflected, rotation: Number.isFinite(rotation) ? (angle % 360 + 360) % 360 : 0 }];
    }
  }

  const api = { StrokeRelay, transformPoint, selectionPackets, inputBounds };
  if (typeof module === "object" && module.exports) module.exports = api;
  else window.FlockMirrorStrokes = api;
})();
