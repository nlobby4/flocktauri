(function () {
  // Selection moves and clones place their pixels with an IMG transfer. This
  // helper assembles a source's transfer, reflects each layer image into the
  // mirror area, and sends the result from the hidden guest with FlockMod's
  // own Transfer, so the server sees an ordinary selection upload.

  class SelectionTransfer {
    constructor() {
      this.transfers = new Map();
    }

    reset() {
      this.transfers.clear();
    }

    // Returns the completed transfer once every layer has arrived, else null.
    accept(packet) {
      if (packet?.command !== "IMG" || packet.action !== "PARTIAL" || packet.ttype !== "selection") return null;
      const key = String(packet.timestamp);
      let transfer = this.transfers.get(key);
      if (packet.firstPart) {
        this.onStart?.(packet.timestamp);
        transfer = { timestamp: packet.timestamp, layerCount: packet.layerCount || 1, layers: new Map() };
        this.transfers.set(key, transfer);
        // A stale, unfinished transfer can never complete; keep only a few.
        while (this.transfers.size > 4) this.transfers.delete(this.transfers.keys().next().value);
      }
      if (!transfer || typeof packet.chunk !== "string") return null;
      if (Number.isFinite(packet.layerCount)) transfer.layerCount = packet.layerCount;
      let layer = transfer.layers.get(packet.layer);
      if (!layer) {
        if (packet.position !== 1) return null;
        layer = { layer: packet.layer, chunks: [] };
        transfer.layers.set(packet.layer, layer);
      }
      if (packet.position !== layer.chunks.length + 1) {
        this.transfers.delete(key);
        return null;
      }
      Object.assign(layer, {
        x: packet.x, y: packet.y, width: packet.width, height: packet.height,
        rotation: packet.rotation || 0, max: packet.max
      });
      if (packet.compressed !== undefined) layer.compressed = packet.compressed;
      if (packet.format !== undefined) layer.format = packet.format;
      layer.chunks.push(packet.chunk);
      const layers = [...transfer.layers.values()];
      if (layers.length < transfer.layerCount || layers.some(item => item.chunks.length !== item.max)) return null;
      this.transfers.delete(key);
      return {
        timestamp: transfer.timestamp,
        layers: layers.map(({ chunks, ...item }) => ({ ...item, data: chunks.join("") }))
      };
    }
  }

  async function gunzip(bytes) {
    if (typeof pako !== "undefined") return pako.ungzip(bytes);
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }

  function fromBase64(text) {
    return Uint8Array.from(atob(text), char => char.charCodeAt(0));
  }

  // A transfer layer carries base64 of the PNG data URL. When FlockMod could
  // compress it, it is base64 of the gzipped data URL instead. Since 13.5.12 a
  // layer with format "url" carries the data URL itself.
  async function decodeLayer(layer) {
    if (layer.format === "url") return layer.data;
    if (!layer.compressed) return atob(layer.data);
    const bytes = await gunzip(fromBase64(layer.data));
    let text = "";
    for (let i = 0; i < bytes.length; i += 8192) text += String.fromCharCode.apply(null, bytes.subarray(i, i + 8192));
    return text;
  }

  function loadImage(src) {
    return new Promise((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = reject;
      image.src = src;
    });
  }

  function intersect(a, b) {
    const x = Math.max(a.x, b.x);
    const y = Math.max(a.y, b.y);
    const right = Math.min(a.x + a.w, b.x + b.w);
    const bottom = Math.min(a.y + a.h, b.y + b.h);
    return right > x && bottom > y ? { x, y, w: right - x, h: bottom - y } : null;
  }

  // Board-space bounds of an image drawn the way putData draws it: rotated
  // about its center by a whole number of degrees.
  function placedBounds(layer, image) {
    const angle = parseInt(layer.rotation, 10) || 0;
    const cx = layer.x + image.width / 2;
    const cy = layer.y + image.height / 2;
    if (!angle) return { x: layer.x, y: layer.y, w: image.width, h: image.height, angle, cx, cy };
    const radians = angle * Math.PI / 180;
    const w = Math.abs(image.width * Math.cos(radians)) + Math.abs(image.height * Math.sin(radians));
    const h = Math.abs(image.width * Math.sin(radians)) + Math.abs(image.height * Math.cos(radians));
    return { x: cx - w / 2, y: cy - h / 2, w, h, angle, cx, cy };
  }

  // Reflects one decoded layer into the area. `bounds` is the source region
  // whose reflection lands inside the area (FlockMirrorStrokes.inputBounds).
  // Returns null when no visible pixel lands in the area.
  async function reflect(layer, area, mode, offset, bounds) {
    if (!bounds) return null;
    const image = await loadImage(await decodeLayer(layer));
    const placed = placedBounds(layer, image);
    const source = intersect(placed, bounds);
    if (!source) return null;
    const flipX = mode === "x" || mode === "both";
    const flipY = mode === "y" || mode === "both";
    const sx = flipX ? -1 : 1;
    const sy = flipY ? -1 : 1;
    const tx = (flipX ? 2 * area.x + area.w : 0) + (offset?.x ?? 0);
    const ty = (flipY ? 2 * area.y + area.h : 0) + (offset?.y ?? 0);
    const left = Math.floor(Math.min(sx * source.x, sx * (source.x + source.w)) + tx);
    const top = Math.floor(Math.min(sy * source.y, sy * (source.y + source.h)) + ty);
    const right = Math.ceil(Math.max(sx * source.x, sx * (source.x + source.w)) + tx);
    const bottom = Math.ceil(Math.max(sy * source.y, sy * (source.y + source.h)) + ty);
    const width = right - left;
    const height = bottom - top;
    if (width <= 0 || height <= 0) return null;
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    ctx.setTransform(sx, 0, 0, sy, tx - left, ty - top);
    ctx.beginPath();
    ctx.rect(source.x, source.y, source.w, source.h);
    ctx.clip();
    ctx.translate(placed.cx, placed.cy);
    if (placed.angle) ctx.rotate(placed.angle * Math.PI / 180);
    // Match putData: whole quarter turns are drawn without smoothing.
    ctx.imageSmoothingEnabled = placed.angle % 90 !== 0;
    ctx.drawImage(image, -image.width / 2, -image.height / 2);
    const pixels = ctx.getImageData(0, 0, width, height).data;
    let visible = false;
    for (let i = 3; i < pixels.length; i += 4) {
      if (pixels[i]) {
        visible = true;
        break;
      }
    }
    if (!visible) return null;
    return { layer: layer.layer, x: left, y: top, width, height, data: btoa(canvas.toDataURL("image/png")) };
  }

  // Runs in the guest realm, where FlockMod's Transfer and sendChunk exist.
  // `beforeChunks` runs once, right before the first data chunk, after the
  // server accepted the upload.
  function send(images, beforeChunks, isCurrent = () => true) {
    const transfer = new Transfer("BROADCAST", null, "selection", Date.now(), true);
    let started = false;
    $(transfer).on("transferStart transferChunkReady", event => {
      // Once pixels are going out, finish even if the settings changed, so
      // the board isn't left with a cleared origin and half a destination.
      if (!started && !isCurrent()) {
        transfer.fail();
        return;
      }
      if (event.type === "transferChunkReady" && !started) {
        started = true;
        beforeChunks?.();
      }
      sendChunk(event);
    });
    $(transfer).on("transferFail", () => room.deleteTransfer(transfer.username, transfer.ttype, transfer.timestamp));
    for (const image of images) {
      transfer.addData(image.layer, image.x, image.y, image.width, image.height, 0, image.data);
    }
    room.addTransfer(transfer);
    transfer.send();
    return transfer;
  }

  const api = { SelectionTransfer, decodeLayer, reflect, send };
  if (typeof module === "object" && module.exports) module.exports = api;
  else window.FlockMirrorImages = api;
})();
