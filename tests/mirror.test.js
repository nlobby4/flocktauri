const assert = require("node:assert/strict");
const zlib = require("node:zlib");
const { StrokeRelay, transformPoint, selectionPackets, inputBounds } = require("../extension/mirror-strokes.js");
const { SelectionTransfer, decodeLayer } = require("../extension/mirror-images.js");

const area = { x: 10, y: 20, w: 60, h: 40 };
const point = { x: 25, y: 30 };
assert.deepEqual(transformPoint(point, area), { x: 55, y: 30 });
assert.deepEqual(transformPoint(point, area, "y"), { x: 25, y: 50 });
assert.deepEqual(transformPoint(point, area, "both"), { x: 55, y: 50 });
assert.deepEqual(transformPoint(point, area, "both", { x: 4, y: -8 }), { x: 59, y: 42 });

const bc = (action, data) => ({ command: "BC", action, ...data });
const pen = (action, x, y) => bc(action, { x, y });

{
  const relay = new StrokeRelay(area);
  assert.deepEqual(relay.relay(pen("Pm", 25, 30)), [], "idle movement is ignored");
  assert.deepEqual(relay.relay(pen("Pd", 25, 30)), [pen("Pd", 55, 30)]);
  assert.deepEqual(relay.relay(pen("Pm", 45, 30)), [pen("Pm", 35, 30)]);
  assert.deepEqual(relay.relay(pen("Pm", 85, 40)), [pen("Pm", 10, 36.25)], "leaving the area keeps the guest's pen down at the edge");
  assert.deepEqual(relay.relay(pen("Pm", 90, 45)), []);
  assert.deepEqual(relay.relay(pen("Pm", 50, 35)), [pen("Pm", 10, 40), pen("Pm", 30, 35)], "coming back in runs straight from the exit to the entry point");
  assert.deepEqual(relay.relay(pen("Pu", 40, 35)), [pen("Pu", 40, 35)]);
  assert.deepEqual(relay.relay(pen("Pm", 25, 30)), []);
  assert.deepEqual(relay.reset(), []);
}

{
  const relay = new StrokeRelay(area, "both");
  assert.deepEqual(relay.relay(pen("Pd", 0, 40)), []);
  assert.deepEqual(relay.relay(pen("Pm", 80, 40)), [
    pen("Pd", 70, 40), pen("Pm", 10, 40)
  ], "a sampled segment can cross the area with both endpoints outside");
  assert.deepEqual(relay.relay(pen("Pu", 80, 80)), [pen("Pu", 10, 40)], "pen up outside lifts at the edge where the stroke left");
  assert.deepEqual(relay.relay(pen("Pd", 0, 15)), []);
  assert.deepEqual(relay.relay(pen("Pu", 80, 15)), [], "a parallel segment outside has no intersection");
  assert.deepEqual(relay.relay(pen("Pd", 80, 30)), []);
  assert.deepEqual(relay.relay(pen("Pu", 60, 30)), [pen("Pd", 10, 50), pen("Pm", 20, 50), pen("Pu", 20, 50)]);
  assert.deepEqual(relay.relay(pen("Pd", 20, 25)), [pen("Pd", 60, 55)]);
  assert.deepEqual(relay.relay(pen("Pu", 0, 25)), [pen("Pm", 70, 55), pen("Pu", 70, 55)]);
  assert.deepEqual(relay.relay(pen("Pd", 10, 20)), [pen("Pd", 70, 60)]);
  assert.deepEqual(relay.relay(pen("Pu", 10, 20)), [pen("Pu", 70, 60)]);
}

{
  // A stroke that wanders out of the area and back stays one stroke on the guest: one Pd, one Pu,
  // with per-point pressure kept, edge points included.
  const relay = new StrokeRelay(area);
  const press = (action, x, y, p) => bc(action, { x, y, p });
  const out = [
    press("Pd", 25, 30, 0.2), press("Pm", 45, 30, 0.4), press("Pm", 85, 30, 0.8),
    press("Pm", 90, 50, 0.6), press("Pm", 50, 50, 0.2), press("Pm", 40, 40, 0.5), press("Pu", 40, 40, 0.5)
  ].flatMap(packet => relay.relay(packet));
  const actions = out.map(packet => packet.action);
  assert.equal(actions.filter(a => a === "Pd").length, 1, `one pen down: ${actions}`);
  assert.equal(actions.filter(a => a === "Pu").length, 1, `one pen up: ${actions}`);
  assert.equal(actions.at(-1), "Pu");
  assert.deepEqual(out.slice(0, 3), [press("Pd", 55, 30, 0.2), press("Pm", 35, 30, 0.4), press("Pm", 10, 30, 0.65)],
    "the exit point on the edge gets the pressure between its neighbours");
  assert.deepEqual(out[3], press("Pm", 10, 50, 0.4), "re-entry runs to the entry point with its pressure");
  assert(out.every(packet => Number.isFinite(packet.p)), "every pen packet carries pressure");
}

{
  // 13.5.12 custom brush: every tool option reaches the guest as sent (tip image, jitter, scatter,
  // per-stroke seed), the tip angle and the pen's pose (tl/ta/tw) are mirrored, and a Pd the relay
  // makes up (entering the area) still carries the pose so tilt options keep working.
  const tip = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
  const relay = new StrokeRelay(area);
  const options = [
    ["image", tip], ["spacing", 12], ["scatter", 40], ["sizejitter", 30], ["anglejitter", 20],
    ["tiltroundness", 80], ["direction", "tilt"], ["blendmode", "multiply"], ["seed", 12345],
    ["rotationvalue", 77], ["dualtip", tip], ["texture", tip], ["pressure", [true, 1]]
  ];
  assert.deepEqual(relay.relay(bc("Bch", { brush: "custom" })), [bc("Bch", { brush: "custom" })]);
  for (const [option, value] of options) {
    assert.deepEqual(relay.relay(bc("Bop", { option, value })), [bc("Bop", { option, value })], `custom brush option ${option}`);
  }
  assert.deepEqual(relay.relay(bc("Bop", { option: "angle", value: 30 })), [bc("Bop", { option: "angle", value: 330 })],
    "a tip angle added to the (mirrored) tilt turns the other way");
  assert.deepEqual(relay.relay(bc("Bop", { option: "direction", value: "none" })),
    [bc("Bop", { option: "direction", value: "none" }), bc("Bop", { option: "angle", value: 150 })],
    "on its own the tip angle is mirrored as a direction, and resent when the direction option changes");
  assert.deepEqual(relay.relay(bc("Bop", { option: "direction", value: "random" })), [bc("Bop", { option: "direction", value: "random" })]);
  assert.deepEqual(new StrokeRelay(area, "both").relay(bc("Bop", { option: "angle", value: 30 })), [bc("Bop", { option: "angle", value: 210 })]);
  const posed = (action, x, y, extra) => bc(action, { x, y, p: 0.5, ...extra });
  assert.deepEqual(relay.relay(posed("Pd", 25, 30, { tl: 0.6, ta: 30, tw: 90 })), [posed("Pd", 55, 30, { tl: 0.6, ta: 150, tw: 90 })],
    "pen down carries the mirrored tilt and twist");
  assert.deepEqual(relay.relay(posed("Pm", 45, 30)), [posed("Pm", 35, 30)], "an unchanged pose isn't sent again");
  assert.deepEqual(relay.relay(posed("Pm", 50, 30, { tl: 1, ta: 0 })), [posed("Pm", 30, 30, { tl: 1, ta: 180 })], "a changed pose is");
  relay.relay(posed("Pu", 50, 30));
  assert.deepEqual(relay.relay(posed("Pd", 0, 30, { tl: 0.4, ta: 90 })), [], "starts outside");
  assert.deepEqual(relay.relay(posed("Pm", 20, 30)), [posed("Pd", 70, 30, { tl: 0.4, ta: 90 }), posed("Pm", 60, 30)],
    "entering the area puts the pen down with the pose it has");
  relay.relay(posed("Pu", 20, 30));
  assert.deepEqual(relay.relay(posed("Pd", 25, 30)), [posed("Pd", 55, 30)], "a pen down without a pose clears it");
  assert.deepEqual(new StrokeRelay(area, "y").relay(posed("Pd", 25, 30, { tl: 1, ta: 30 })), [posed("Pd", 25, 50, { tl: 1, ta: 330 })]);
}

{
  const relay = new StrokeRelay(area);
  relay.relay(pen("Pd", 20, 30));
  assert.deepEqual(relay.relay(bc("Pcl")), [bc("Pcl")]);
  assert.deepEqual(relay.relay(pen("Pm", 40, 30)), []);
  relay.relay(pen("Pd", 20, 30));
  assert.deepEqual(relay.reset(), [pen("Pu", 60, 30)]);
  assert.deepEqual(relay.relay(pen("Pu", 40, 30)), []);
}

{
  // A stroke that leaves the area stays open, carries on when it comes back, and a Cancel removes it on the guest
  const relay = new StrokeRelay(area);
  assert.deepEqual(relay.relay(pen("Pd", 25, 30)), [pen("Pd", 55, 30)]);
  assert.deepEqual(relay.relay(pen("Pm", 45, 30)), [pen("Pm", 35, 30)]);
  assert.deepEqual(relay.relay(pen("Pm", 85, 40)), [pen("Pm", 10, 36.25)], "a stroke leaving the area stays open");
  assert.deepEqual(relay.relay(pen("Pm", 90, 45)), []);
  assert.deepEqual(relay.relay(pen("Pm", 50, 35)), [pen("Pm", 10, 40), pen("Pm", 30, 35)], "and carries on when it comes back");
  assert.deepEqual(relay.relay(bc("Pcl")), [bc("Pcl")], "a cancel removes the stroke on the guest");
  assert.deepEqual(relay.relay(pen("Pd", 25, 30)), [pen("Pd", 55, 30)]);
  assert.deepEqual(relay.relay(bc("Bop", { option: "pressure", value: [true, 0.5] })), [bc("Bop", { option: "pressure", value: [true, 0.5] })]);
  assert.deepEqual(relay.relay(pen("Pm", 45, 30)), [pen("Pm", 35, 30)]);
  assert.deepEqual(relay.relay(pen("Pm", 85, 40)), [pen("Pm", 10, 36.25)]);
  assert.deepEqual(relay.relay(pen("Pu", 90, 45)), [pen("Pu", 10, 36.25)], "the stroke is committed at pen up");
  relay.relay(pen("Pd", 25, 30));
  assert.deepEqual(relay.reset(), [pen("Pu", 55, 30)], "a pause or area change mid-stroke commits it");
}

{
  const relay = new StrokeRelay(area, "both");
  for (const packet of [
    bc("Bch", { brush: "blend" }), bc("Bop", { option: "size", value: 16 }),
    bc("Cch", { color: "#123456" }), bc("La", { layer: 2 }),
    bc("Mfd", { code: 16 }), bc("Mfu", { code: 16 })
  ]) {
    assert.deepEqual(relay.relay({ ...packet, from: "Kyle", time: 10 }), [packet]);
  }
  const sample = bc("Brp", { brush: "blend", parameters: { type: "plot", color: "#123456", x: 25, y: 30 } });
  assert.deepEqual(relay.relay(sample), [{ ...sample, parameters: { ...sample.parameters, x: 55, y: 50 } }]);
  assert.equal(sample.parameters.x, 25, "the source packet is unchanged");
  assert.deepEqual(relay.relay({ ...sample, parameters: { ...sample.parameters, x: 90 } }), []);
  assert.deepEqual(relay.relay(bc("Brp", { brush: "selection", parameters: { action: "clear" } })), []);
  assert.deepEqual(relay.relay(bc("Kp", { key: "a" })), []);
  assert.deepEqual(relay.relay({ command: "IMG" }), []);
  assert.deepEqual(relay.relay(bc("Sch", { status: "busy" })), []);
  for (const brush of ["text", "selection", "fill"]) {
    relay.relay(bc("Bch", { brush }));
    assert.deepEqual(relay.relay(pen("Pd", 25, 30)), []);
    assert.deepEqual(relay.relay(pen("Pu", 25, 30)), []);
  }
  relay.relay(bc("Bch", { brush: "pen" }));
  assert.deepEqual(relay.relay(bc("Upm", { status: true })), []);
  assert.deepEqual(relay.relay(pen("Pd", 25, 30)), []);
  assert.deepEqual(relay.relay(bc("Upm", { status: false })), []);
  assert.deepEqual(relay.relay(pen("Pd", 25, 30)), [pen("Pd", 55, 50)]);
}

{
  const relay = new StrokeRelay(area, "y");
  relay.relay(bc("Bch", { brush: "rect" }));
  relay.relay(pen("Pd", 16, 26));
  assert.deepEqual(relay.relay(pen("Pu", 65, 50)), [pen("Pd", 16, 54), pen("Pm", 65, 30), pen("Pu", 65, 30)]);
  relay.relay(pen("Pd", 5, 15));
  assert.deepEqual(relay.relay(pen("Pu", 75, 65)), [], "an enclosing outline has no edges in the area");
  relay.relay(pen("Pd", 5, 26));
  assert.deepEqual(relay.relay(pen("Pu", 65, 50)), [], "a partial outline must not create an edge at the cut");
  relay.relay(bc("Bop", { option: "fill", value: true }));
  assert.deepEqual(relay.relay(pen("Pd", 5, 26)), []);
  assert.deepEqual(relay.relay(pen("Pm", 77, 47)), [], "a shape's preview does not create extra shapes");
  assert.deepEqual(relay.relay(pen("Pu", 65, 50)), [pen("Pd", 10, 54), pen("Pm", 65, 30), pen("Pu", 65, 30)]);
  relay.relay(bc("Bch", { brush: "line" }));
  relay.relay(pen("Pd", 5, 25));
  assert.deepEqual(relay.relay(pen("Pu", 75, 60)), [
    pen("Pd", 10, 52.5), pen("Pm", 70, 22.5), pen("Pu", 70, 22.5)
  ]);
  relay.relay(bc("Bch", { brush: "ellipse" }));
  relay.relay(pen("Pd", 20, 32));
  assert.deepEqual(relay.relay(pen("Pu", 60, 38)), [pen("Pd", 20, 48), pen("Pm", 60, 42), pen("Pu", 60, 42)]);
  relay.relay(pen("Pd", 2, 32));
  assert.deepEqual(relay.relay(pen("Pu", 9, 38)), []);
  relay.relay(bc("Bop", { option: "fill", value: true }));
  relay.relay(pen("Pd", 2, 32));
  assert.deepEqual(relay.relay(pen("Pu", 60, 38)), [], "a partial ellipse sends no replacement geometry");
}

{
  const relay = new StrokeRelay(area);
  relay.relay(bc("Bch", { brush: "rect" }));
  const square = bc("Bop", { option: "aspectratio", value: true });
  relay.relay(square);
  relay.relay(bc("Bop", { option: "fill", value: true }));
  relay.relay(bc("Bch", { brush: "line" }));
  relay.relay(bc("Bch", { brush: "rect" }));
  relay.relay(pen("Pd", 15, 35));
  assert.deepEqual(relay.relay(pen("Pu", 55, 85)), [
    { ...square, value: false },
    pen("Pd", 65, 35), pen("Pm", 25, 60), pen("Pu", 25, 60),
    square
  ]);
  const silhouette = bc("Sic", { x: 20, y: 25, width: 10, height: 15, rotation: 30 });
  assert.deepEqual(relay.relay(silhouette), [{ ...silhouette, x: 50, rotation: 150 }]);
  assert.deepEqual(new StrokeRelay(area, "y").relay(silhouette), [{ ...silhouette, y: 40, rotation: 330 }]);
  assert.deepEqual(new StrokeRelay(area, "both").relay(silhouette), [{ ...silhouette, x: 50, y: 40, rotation: 210 }]);
  assert.deepEqual(relay.relay({ ...silhouette, x: 74 }), []);
}

const rectPoints = [{ x: 20, y: 30 }, { x: 40, y: 30 }, { x: 40, y: 50 }, { x: 20, y: 50 }];
const selectRect = (relay, x1 = 20, y1 = 30, x2 = 40, y2 = 50) => {
  relay.relay(pen("Pd", x1, y1));
  relay.relay(pen("Pm", x2, y2));
  return relay.relay(pen("Pu", x2, y2));
};
const fill = bc("Brp", { brush: "selection", parameters: { action: "fill" } });
const isPen = item => /^P[dmu]$/.test(item.action);

{
  const relay = new StrokeRelay(area);
  for (const packet of [bc("Bch", { brush: "selection" }), bc("Bop", { option: "selectiontype", value: false }), bc("La", { layer: 0 })]) {
    assert.deepEqual(relay.relay(packet), [packet]);
  }
  assert.deepEqual(relay.relay(pen("Pd", 20, 30)), [], "the selection's own strokes are not relayed");
  assert.deepEqual(relay.relay(pen("Pm", 40, 50)), []);
  assert.deepEqual(relay.relay(pen("Pu", 40, 50)), []);
  const packets = relay.relay(fill);
  assert.deepEqual(packets, [
    ...selectionPackets(rectPoints, "fill", [0], area, "x"),
    bc("Bch", { brush: "selection" }), bc("La", { layer: 0 })
  ]);
  assert.deepEqual(packets.filter(isPen), [
    pen("Pd", 60, 30), pen("Pm", 40, 30), pen("Pm", 40, 50), pen("Pu", 60, 50)
  ]);
  assert.deepEqual(relay.relay(fill), [], "the selection is dropped after an action");
}

{
  const relay = new StrokeRelay(area);
  relay.relay(bc("Bch", { brush: "selection" }));
  relay.relay(bc("Bop", { option: "selectiontype", value: true }));
  relay.relay(bc("La", { layer: 0 }));
  relay.relay(pen("Pd", 20, 30));
  relay.relay(pen("Pm", 90, 30));
  relay.relay(pen("Pm", 90, 50));
  relay.relay(pen("Pu", 20, 50));
  const vertices = relay.relay(fill).filter(isPen);
  assert.ok(vertices.length >= 4);
  for (const v of vertices) {
    assert.ok(v.x >= area.x && v.x <= area.x + area.w && v.y >= area.y && v.y <= area.y + area.h, "lasso vertices are clipped");
  }
  assert.ok(vertices.some(v => v.x === 10), "the clip edge at x=70 reflects to x=10");
  assert.ok(vertices.some(v => v.x === 60), "the vertex at x=20 reflects to x=60");
}

{
  const relay = new StrokeRelay(area);
  relay.relay(bc("Bch", { brush: "selection" }));
  relay.relay(pen("Pd", 20, 30));
  relay.relay(pen("Pu", 20, 30));
  assert.deepEqual(relay.relay(fill), [], "a click without a drag is dropped");
}

{
  const relay = new StrokeRelay(area);
  relay.relay(bc("Bch", { brush: "selection" }));
  relay.relay(bc("Bop", { option: "expand", value: 5 }));
  selectRect(relay);
  const packets = relay.relay(fill);
  assert.deepEqual(packets.find(item => item.action === "Pd"), pen("Pd", 65, 25), "expanded by 5 then reflected");
  assert.deepEqual(packets.filter(item => item.action === "Pu"), [pen("Pu", 65, 55)]);
}

{
  const relay = new StrokeRelay(area);
  relay.relay(bc("Bch", { brush: "selection" }));
  relay.relay(bc("Bop", { option: "selectionmode", value: true }));
  selectRect(relay);
  assert.deepEqual(relay.relay(fill), [], "a magic lasso can't be rebuilt");
  const resolved = { points: rectPoints, layers: [0] };
  assert.deepEqual(relay.relay(fill, resolved), [
    ...selectionPackets(rectPoints, "fill", [0], area, "x"),
    bc("Bch", { brush: "selection" })
  ]);
}

{
  const relay = new StrokeRelay(area);
  relay.relay(bc("Bch", { brush: "selection" }));
  relay.relay(bc("Bop", { option: "multilayer", value: true }));
  relay.relay(bc("Bop", { option: "allowedlayers", value: [0, 2] }));
  selectRect(relay);
  const packets = relay.relay(fill);
  assert.deepEqual(packets, [
    ...selectionPackets(rectPoints, "fill", [0, 2], area, "x"),
    bc("Bch", { brush: "selection" })
  ]);
  assert.deepEqual(packets.filter(item => item.action === "Bop"), [
    bc("Bop", { option: "selectionmode", value: false }), bc("Bop", { option: "selectiontype", value: true }),
    bc("Bop", { option: "expand", value: 0 }), bc("Bop", { option: "multilayer", value: true }),
    bc("Bop", { option: "allowedlayers", value: [0, 2] })
  ]);
  assert.ok(!packets.some(item => item.action === "La"));
}

{
  const move = bc("Brp", { brush: "selection", parameters: { action: "move" } });
  const clone = bc("Brp", { brush: "selection", parameters: { action: "clone" } });
  const placed = (x, y) => ({ layers: [{ layer: 0, x, y, width: 20, height: 20, rotation: 0 }] });
  const start = (ownStrokes = true) => {
    const relay = new StrokeRelay(area, "x", undefined, { ownStrokes });
    relay.relay(bc("Bch", { brush: "selection" }));
    relay.relay(bc("La", { layer: 0 }));
    selectRect(relay);
    return relay;
  };

  let relay = start(false);
  assert.deepEqual(relay.relay(move), []);
  assert.equal(relay.pendingEdit.action, "move");
  let edit = relay.takeEdit(placed(20, 30));
  assert.equal(edit.action, "move");
  assert.equal(edit.canceled, true, "a chosen user's pixels put back in place cancel the move");
  assert.deepEqual(edit.clear(), []);
  assert.equal(relay.pendingEdit, null);

  // Your own Flip, or a clone confirmed without moving, is still mirrored.
  relay = start();
  relay.relay(move);
  assert.equal(relay.takeEdit(placed(20, 30)).canceled, false, "your own in-place move is not a cancel");
  relay = start();
  relay.relay(clone);
  assert.equal(relay.takeEdit(placed(20, 30)).canceled, false, "your own in-place clone is mirrored");

  // An upload claims the pending move; a different upload is a paste.
  relay = start(false);
  relay.relay(move);
  relay.claimEdit(111);
  assert.equal(relay.takeEdit({ ...placed(25, 30), timestamp: 222 }).action, "paste", "another upload doesn't take a claimed move");
  assert.equal(relay.takeEdit({ ...placed(25, 30), timestamp: 111 }).action, "move");

  // A chosen user who starts drawing before any upload put the move back.
  relay = start(false);
  relay.relay(move);
  relay.relay(bc("Bch", { brush: "pen" }));
  relay.relay(bc("Pd", { x: 5, y: 5 }));
  assert.equal(relay.pendingEdit, null, "drawing before the upload drops a chosen user's move");

  relay = start();
  relay.relay(move);
  edit = relay.takeEdit(placed(25, 30));
  assert.equal(edit.canceled, false);
  const clear = edit.clear();
  assert.deepEqual(clear, [
    ...selectionPackets(rectPoints, "clear", [0], area, "x"),
    bc("Bch", { brush: "selection" }), bc("La", { layer: 0 })
  ]);
  assert.equal(clear.find(item => item.action === "Brp").parameters.action, "clear");

  relay = start();
  relay.relay(move);
  edit = relay.takeEdit({ layers: [{ ...placed(20, 30).layers[0], rotation: 90 }] });
  assert.equal(edit.canceled, false, "a rotated transfer is not in place");

  relay = start();
  relay.relay(move);
  relay.pendingEdit.canceled = true;
  assert.equal(relay.takeEdit(placed(60, 40)).canceled, true);

  relay = start();
  relay.relay(move);
  assert.equal(relay.takeEdit(placed(25, 30), { canceled: true }).canceled, true);

  relay = start();
  assert.deepEqual(relay.relay(clone), []);
  edit = relay.takeEdit(placed(25, 30));
  assert.equal(edit.action, "clone");
  assert.equal(edit.canceled, false);
  assert.deepEqual(edit.clear(), []);

  relay = new StrokeRelay(area);
  edit = relay.takeEdit(placed(25, 30));
  assert.equal(edit.action, "paste");
  assert.equal(edit.canceled, false);
  assert.deepEqual(edit.clear(), []);

  relay = start();
  relay.relay(move);
  assert.deepEqual(relay.takeDeletedMove(), clear);
  assert.deepEqual(relay.takeDeletedMove(), []);
  relay = start();
  relay.relay(clone);
  assert.deepEqual(relay.takeDeletedMove(), []);

  // A late clear lifts a stroke being mirrored and puts it down again.
  relay = start();
  relay.relay(move);
  relay.relay(bc("Bch", { brush: "pen" }));
  relay.relay(bc("Pd", { x: 22, y: 32 }));
  relay.relay(bc("Pm", { x: 24, y: 32 }));
  const late = relay.takeDeletedMove();
  assert.equal(late[0].action, "Pu", "the stroke is lifted before the edit");
  assert.deepEqual(late.at(-1), bc("Pd", relay.point({ x: 24, y: 32 })), "and put down again at its tip");
  assert.equal(late.at(-3).action, "Bch");
  assert.ok(relay.relay(bc("Pm", { x: 26, y: 32 })).some(p => p.action === "Pm"), "the stroke carries on");
}

{
  const offset = { x: 23, y: -9 };
  assert.deepEqual(transformPoint(point, area, "none", offset), { x: 48, y: 21 });
  assert.deepEqual(inputBounds(area, "none", offset), { x: 10, y: 29, w: 37, h: 31 });
  const relay = new StrokeRelay(area, "none", offset);
  assert.deepEqual(relay.relay(pen("Pd", 25, 35)), [pen("Pd", 48, 26)]);
  assert.deepEqual(relay.relay(pen("Pu", 30, 40)), [pen("Pu", 53, 31)]);
}

{
  const part = { command: "IMG", action: "PARTIAL", ttype: "selection", timestamp: 111 };
  const layer = { x: 20, y: 30, width: 20, height: 20, rotation: 0, max: 2, layer: 0, compressed: false };
  const chunk = (position, text) => ({ ...part, ...layer, position, chunk: text });
  let transfer = new SelectionTransfer();
  assert.equal(transfer.accept({ ...part, firstPart: true, layerCount: 1 }), null);
  assert.equal(transfer.accept(chunk(1, "AAAA")), null);
  assert.deepEqual(transfer.accept(chunk(2, "BBBB")), {
    timestamp: 111,
    layers: [{ layer: 0, x: 20, y: 30, width: 20, height: 20, rotation: 0, max: 2, compressed: false, data: "AAAABBBB" }]
  });
  assert.equal(transfer.accept(chunk(2, "BBBB")), null, "a finished transfer is forgotten");

  transfer = new SelectionTransfer();
  transfer.accept({ ...part, firstPart: true, layerCount: 1 });
  assert.equal(transfer.accept(chunk(2, "BBBB")), null, "a first chunk must be position 1");
  assert.equal(transfer.accept(chunk(1, "AAAA")), null);
  assert.equal(transfer.accept(chunk(3, "CCCC")), null, "an out-of-order chunk resets the transfer");
  assert.equal(transfer.accept(chunk(2, "BBBB")), null);

  transfer = new SelectionTransfer();
  const other = { ...part, ttype: "image" };
  assert.equal(transfer.accept({ ...other, firstPart: true, layerCount: 1 }), null);
  assert.equal(transfer.accept({ ...other, ...layer, position: 1, chunk: "AAAA" }), null);
}

const decodeTests = async () => {
  const plain = "data:image/png;base64,iVBOR";
  assert.equal(await decodeLayer({ compressed: false, data: Buffer.from(plain).toString("base64") }), plain);
  const url = "data:image/png;base64," + "iVBORw0KGgo".repeat(2000);
  const data = Buffer.from(zlib.gzipSync(Buffer.from(url))).toString("base64");
  assert.equal(await decodeLayer({ compressed: true, data }), url);
};

decodeTests().then(() => console.log("Mirror stroke tests passed"), error => {
  console.error(error);
  process.exit(1);
});

console.log("mirror ok");
