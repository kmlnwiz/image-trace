"use strict";

const DICE_TYPE_SETTINGS_KEY = "motion-lab:dice-type-settings:v1";
const TURN = Math.PI * 2;
const { multiply, axisAngle, slerp, rotate, add, scale, IDENTITY } = SolidMesh;

const element = (id) => document.querySelector(`#${id}`);
const elements = Object.fromEntries([
  "kind", "kindPicker", "count", "countValue",
  "textInput", "textDirection", "shuffleButton", "fontStyle", "fontSize", "fontSizeValue", "autoTextColor", "textColor", "textColorControl",
  "net", "faceSettings", "faceName", "faceColor", "faceText", "faceTextControl", "frontButton", "repaintButton",
  "colorCount", "palette", "color1", "color2", "color3", "color4", "color5", "color6", "lineWidth", "lineWidthValue", "lineColor", "backgroundColor",
  "size", "sizeValue", "tilt", "tiltValue", "yaw", "yawValue", "perspective", "perspectiveValue", "shade", "shadeValue", "glow", "glowValue",
  "startFrom", "buildTime", "buildTimeValue", "buildTimeControl", "motion", "duration", "durationValue", "turns", "turnsValue", "turnsControl", "easing", "easingControl", "stagger", "staggerValue", "staggerControl",
  "ending", "foldTime", "foldTimeValue", "foldTimeControl", "foldOrder", "foldOrderControl", "previewSpeed", "imageTime", "outputSize", "stageStatus", "stageDimensions", "canvasMessage",
].map((id) => [id, element(id)]));
const canvas = element("previewCanvas");
const context = canvas.getContext("2d");
const renderer = SolidMesh.createRenderer();
// Colours and texts chosen for single faces win over the palette and the sentence.
const state = { seed: 20261226, solid: null, front: 0, selected: 0, colors: {}, texts: {}, pictures: [], picturesKey: "", net: null, tree: null };

const SETTING_CONTROLS = ["kind", "count", "textDirection", "fontStyle", "fontSize", "textColor", "colorCount", "color1", "color2", "color3", "color4", "color5", "color6",
  "lineWidth", "lineColor", "backgroundColor", "size", "tilt", "yaw", "perspective", "shade", "glow", "startFrom", "buildTime", "motion", "duration", "turns", "easing", "stagger",
  "ending", "foldTime", "foldOrder", "previewSpeed", "imageTime", "outputSize"];
const KINDS = { tetra: "4面体", cube: "6面体", octa: "8面体", dodeca: "12面体", icosa: "20面体" };

const number = (name) => Number(elements[name].value);
const openingTime = () => (elements.startFrom.value === "net" ? number("buildTime") : 0);
const closingTime = () => (elements.ending.value === "net" ? number("foldTime") : 0);
const staggerTime = () => (number("count") > 1 ? number("stagger") : 0);

// How the turning comes to rest. It is upright once a turn, so it brakes over as
// many turns as that takes; showing the faces one by one already ends at rest.
function stopping() {
  if (elements.motion.value === "faces" || !number("turns")) return { time: 0, distance: 0 };
  const period = number("duration") / number("turns");
  const time = MotionFinish.brakeTime(period, 3);
  return { time, distance: MotionFinish.brakeDistance(0, period, time) };
}

const finish = MotionFinish.createFinish({
  getPlan() {
    const finishStart = openingTime() + number("duration");
    // Put together from a net, it starts from something it never comes back to.
    return { end: finishStart + stopping().time + closingTime() + staggerTime() * (number("count") - 1), finishStart, loops: !openingTime() };
  },
  onChange: () => refresh(),
  seek: (time, thenPlay) => player.seek(time, thenPlay),
});

function saveSettings() {
  const settings = { text: elements.textInput.value, autoTextColor: elements.autoTextColor.checked, faces: elements.faceSettings.value, seed: state.seed, finish: finish.values() };
  SETTING_CONTROLS.forEach((name) => { settings[name] = elements[name].value; });
  MotionStorage.write(DICE_TYPE_SETTINGS_KEY, settings);
}

function restoreSettings() {
  const settings = MotionStorage.read(DICE_TYPE_SETTINGS_KEY);
  if (!settings || typeof settings !== "object") return;
  SETTING_CONTROLS.forEach((name) => MotionStorage.restoreControl(elements[name], settings[name]));
  // One time used to do for both putting it together and opening it.
  if (settings.buildTime === undefined) MotionStorage.restoreControl(elements.buildTime, settings.foldTime);
  if (typeof settings.text === "string") elements.textInput.value = settings.text;
  if (typeof settings.autoTextColor === "boolean") elements.autoTextColor.checked = settings.autoTextColor;
  if (typeof settings.faces === "string") elements.faceSettings.value = settings.faces;
  if (Number.isFinite(settings.seed)) state.seed = settings.seed;
  finish.restore(settings);
}

// --- the solid and its faces ----------------------------------------------------

function buildSolid() {
  state.solid = SolidMesh.buildSolid(elements.kind.value);
  const { faces } = state.solid;
  const { front, colors, texts } = readFaces();
  const facing = faces.reduce((best, face, index) => (face.normal[2] > faces[best].normal[2] + 1e-6 ? index : best), 0);
  const keep = (source, valid) => Object.fromEntries(Object.entries(source || {}).filter(([face, value]) => Number(face) < faces.length && valid(value)));
  state.colors = keep(colors, (value) => /^#[0-9a-f]{6}$/i.test(value));
  state.texts = keep(texts, (value) => typeof value === "string");
  setFront(Number.isInteger(front) && faces[front] ? front : facing);
}

// What was chosen for single faces sits in one hidden field, so that presets and
// resets carry it. It names its solid: face 3 of a cube means nothing elsewhere.
function readFaces() {
  try {
    const saved = JSON.parse(elements.faceSettings.value || "null");
    return saved?.solid === elements.kind.value ? saved : {};
  } catch {
    return {};
  }
}

function writeFaces() {
  elements.faceSettings.value = JSON.stringify({ solid: elements.kind.value, front: state.front, colors: state.colors, texts: state.texts });
}

function setFront(index) {
  state.front = index;
  state.selected = index;
  state.tree = SolidMesh.netTree(state.solid, index);
  state.net = SolidMesh.netLayout(state.solid, index);
}

// Spaces split the sentence into words; without any, each character gets a face.
function words() {
  const text = elements.textInput.value.trim();
  return /\s/.test(text) ? text.split(/\s+/) : MotionToolkit.graphemes(text);
}

// Walks round from the front, and starts one word later on every further solid,
// so a row of them spells the sentence with its fronts.
function textOf(face, copy = 0) {
  if (number("count") === 1 && Object.hasOwn(state.texts, face)) return state.texts[face];
  const list = words();
  const total = state.solid.faces.length;
  return list[((face - state.front + total) % total + copy) % Math.max(1, list.length)] || "";
}

// How far the text on each face is turned, in whole steps from side to side so it
// stays square to the edges. Every direction is dealt out equally often, as chance
// alone tends to leave most of a cube the same way up. The front is never turned.
function textAngles(copy = 0) {
  const { faces } = state.solid;
  if (elements.textDirection.value !== "random") return faces.map(() => 0);
  const random = MotionToolkit.seededRandom(state.seed + copy * 977);
  const others = faces.map((_, face) => face).filter((face) => face !== state.front);
  for (let index = others.length - 1; index > 0; index -= 1) {
    const swap = Math.floor(random() * (index + 1));
    [others[index], others[swap]] = [others[swap], others[index]];
  }
  const angles = faces.map(() => 0);
  others.forEach((face, index) => { angles[face] = (index + 1) / faces[face].points.length * TURN; });
  return angles;
}

// Gives each face the least used colour that none of its neighbours has yet.
function paletteIndexes() {
  const total = number("colorCount");
  const used = Array(total).fill(0);
  const chosen = [];
  state.tree.order.forEach((face) => {
    const around = new Set(state.solid.faces[face].neighbours.map((neighbour) => chosen[neighbour.face]));
    const options = [...used.keys()].sort((a, b) => around.has(a) - around.has(b) || used[a] - used[b] || a - b);
    [chosen[face]] = options;
    used[options[0]] += 1;
  });
  return chosen;
}

function faceColors() {
  const indexes = paletteIndexes();
  return state.solid.faces.map((_, face) => state.colors[face] || elements[`color${indexes[face] + 1}`].value);
}

const textColorOn = (color) => (elements.autoTextColor.checked ? SolidMesh.readableOn(color) : elements.textColor.value);

function fontFamily() {
  return elements.fontStyle.value === "serif" ? '"Yu Mincho", "Hiragino Mincho ProN", "Noto Serif JP", serif' : '"Yu Gothic", "Hiragino Sans", "Noto Sans JP", sans-serif';
}

// Draws the faces again only when what is on them has changed.
function updatePictures() {
  const { faces } = state.solid;
  const colors = faceColors();
  const copies = Array.from({ length: number("count") }, (_, copy) => faces.map((_, face) => textOf(face, copy)));
  const angles = copies.map((_, copy) => textAngles(copy));
  const key = JSON.stringify([elements.kind.value, colors, copies, angles, colors.map(textColorOn), fontFamily(), number("fontSize"), number("lineWidth"), elements.lineColor.value]);
  if (key === state.picturesKey) return;
  state.picturesKey = key;
  copies.forEach((texts, copy) => {
    const picture = state.pictures[copy] ||= { canvas: document.createElement("canvas"), version: 0 };
    picture.version += 1;
    picture.uv = SolidMesh.drawAtlas(picture.canvas, faces.length, copies.length > 2 ? 1024 : 2048, (target, face, cell) => {
      const { flat, inner, outer } = faces[face];
      const unit = cell * 0.46 / outer;
      target.fillStyle = colors[face];
      target.fillRect(-cell / 2, -cell / 2, cell, cell);
      target.save();
      target.rotate(angles[copy][face]);
      SolidMesh.drawText(target, texts[face], {
        family: fontFamily(), color: textColorOn(colors[face]), size: inner * unit * 1.35 * number("fontSize") / 100, width: inner * unit * 1.7 * Math.max(1, number("fontSize") / 100),
      });
      target.restore();
      if (!number("lineWidth")) return;
      target.beginPath();
      flat.forEach(([x, y]) => target.lineTo(x * unit, -y * unit));
      target.closePath();
      target.lineJoin = "round";
      target.lineWidth = number("lineWidth") / 100 * unit * 2;
      target.strokeStyle = elements.lineColor.value;
      target.stroke();
    });
  });
  state.pictures.length = copies.length;
}

// --- motion ------------------------------------------------------------------------

// How the solid is turned away from its front after `seconds` of steady turning.
// Every motion is back at the front after each loop of the middle.
function turnAt(seconds) {
  const front = state.solid.faces[state.front].pose;
  const done = seconds / number("duration");
  if (elements.motion.value === "faces") {
    const route = [...state.tree.order, state.front];
    const position = MotionPattern.frac(done) * (route.length - 1);
    const step = Math.min(route.length - 2, Math.floor(position));
    // Turns for just over half of each step and rests for the remainder.
    const amount = MotionToolkit.ease(Math.min(1, (position - step) / 0.55), elements.easing.value);
    return slerp(state.solid.faces[route[step]].pose, state.solid.faces[route[step + 1]].pose, amount);
  }
  const turned = done * number("turns") * TURN;
  const spin = elements.motion.value === "spin" ? axisAngle([0, 1, 0], turned) : multiply(axisAngle([1, 0, 0], -turned), axisAngle([0.35, 1, 0.2], turned));
  return multiply(spin, front);
}

function solidAt(time, copy) {
  const { solid, tree } = state;
  const opening = openingTime();
  const closing = closingTime();
  const middle = number("duration");
  const stop = stopping();
  const still = opening + middle + stop.time;
  let open = 0;
  if (opening && time < opening) open = 1 - Math.max(0, time) / opening;
  else if (closing && time > still) open = Math.min(1, (time - still) / closing);
  const overlap = elements.foldOrder.value === "steps" ? 0.7 : 0;
  const span = 1 + (tree.deepest - 1) * overlap;
  const opened = (face) => MotionToolkit.ease(open * span - (tree.depths[face] - 1) * overlap);
  const flatness = MotionToolkit.ease(open);

  // A solid waiting its turn is ahead in the same loop, unless it is still a net.
  const sinceBuilt = opening ? Math.max(0, time - opening) : time;
  const turned = sinceBuilt <= middle ? sinceBuilt : middle + MotionFinish.brake(sinceBuilt - middle, stop.distance, stop.time);
  const view = multiply(axisAngle([1, 0, 0], number("tilt") * Math.PI / 180), axisAngle([0, 1, 0], number("yaw") * Math.PI / 180));
  const turn = multiply(slerp(view, IDENTITY, flatness), turnAt(turned));
  const places = SolidMesh.unfold(solid, tree, opened);
  const faces = solid.faces.map((face, index) => face.points.map((point) => rotate(turn, SolidMesh.place(places[index], point))));

  // 1 is half the shorter side; each solid gets an equal share of the width.
  const shorter = Math.min(canvas.width, canvas.height);
  const [halfWidth, halfHeight] = [canvas.width / shorter, canvas.height / shorter];
  const share = halfWidth * 0.94 / number("count");
  const radius = Math.min(0.8, share * 0.92) * number("size") / 100;
  const flat = state.net.flatMap((face) => face.points);
  const reach = (axis) => (Math.max(...flat.map((point) => point[axis])) - Math.min(...flat.map((point) => point[axis]))) / 2;
  const fitted = Math.min(share * 0.94 / reach(0), halfHeight * 0.88 / reach(1)) * Math.min(1, number("size") / 100);
  const all = faces.flat();
  const middlePoint = [0, 1, 2].map((axis) => {
    const values = all.map((point) => point[axis]);
    return -(Math.max(...values) + Math.min(...values)) / 2 * flatness;
  });
  // Half open, the faces swing towards the viewer and look larger than either end,
  // so the size is held to what still fits. Fades in to leave the closed size alone.
  const distance = 1 / Math.tan(number("perspective") * Math.PI / 360);
  const limit = Math.min(...all.map((point) => {
    const [x, y, z] = add(point, middlePoint);
    const room = (extent, half) => (extent + half * z / distance > 1e-6 ? half / (extent + half * z / distance) : Infinity);
    return Math.min(room(Math.abs(x), share * 0.96), room(Math.abs(y), halfHeight * 0.92));
  }));
  const size = Math.min(MotionToolkit.lerp(radius, fitted, flatness), Math.max(limit, MotionToolkit.lerp(radius, limit, MotionToolkit.ease(Math.min(1, open * 5)))));
  const shift = [(copy - (number("count") - 1) / 2) * share * 2, 0, 0];
  const picture = state.pictures[copy];
  return {
    picture,
    polygons: faces.map((points, index) => ({
      points: points.map((point) => add(scale(add(point, middlePoint), size), shift)),
      normal: rotate(turn, rotate(places[index].turn, solid.faces[index].normal)),
      uv: solid.faces[index].flat.map(([x, y]) => picture.uv(index, x / solid.faces[index].outer, y / solid.faces[index].outer)),
    })),
  };
}

function render(playhead) {
  const time = playhead * finish.end();
  MotionToolkit.paintBackground(context, elements.backgroundColor.value);
  const image = renderer?.render({
    width: canvas.width, height: canvas.height, fieldOfView: number("perspective"), shade: number("shade") / 100,
    solids: state.pictures.map((_, copy) => solidAt(time - copy * staggerTime(), copy)),
  });
  if (image) MotionPattern.drawWithGlow(context, image, number("glow") / 100);
}

// --- panel ---------------------------------------------------------------------------

function choose(select, value) {
  select.value = value;
  select.dispatchEvent(new Event("change", { bubbles: true }));
}

// A small drawing of each solid, lit like the real one.
function buildKindPicker() {
  const accent = getComputedStyle(document.body).getPropertyValue("--tool-accent").trim();
  const view = multiply(axisAngle([1, 0, 0], 0.42), axisAngle([0, 1, 0], -0.5));
  elements.kindPicker.replaceChildren(...Object.entries(KINDS).map(([kind, label]) => {
    const { faces } = SolidMesh.buildSolid(kind);
    const shapes = faces.flatMap((face) => {
      const normal = rotate(view, face.normal);
      if (normal[2] < 0.01) return [];
      const points = face.points.map((point) => rotate(view, point)).map(([x, y]) => `${x.toFixed(3)},${(-y).toFixed(3)}`).join(" ");
      const color = MotionPattern.mixHex(accent, normal[0] * -0.4 + normal[1] * 0.6 + normal[2] * 0.6 > 0.6 ? "#ffffff" : "#101820", Math.min(0.6, Math.abs(normal[0] * -0.4 + normal[1] * 0.6 + normal[2] * 0.6 - 0.6) * 1.1));
      return [`<polygon points="${points}" fill="${color}" />`];
    });
    const button = document.createElement("button");
    button.type = "button";
    button.dataset.value = kind;
    button.innerHTML = `<svg viewBox="-1.08 -1.08 2.16 2.16" aria-hidden="true">${shapes.join("")}</svg><span>${label}</span>`;
    button.addEventListener("click", () => choose(elements.kind, kind));
    return button;
  }));
}

function renderNet() {
  const colors = faceColors();
  const angles = textAngles();
  const name = (index) => (index === state.front ? "正面" : `「${textOf(index) || "空白"}」の面`);
  SolidMesh.renderNet(elements.net, state.net.map((face, index) => ({
    ...face, angle: face.angle + angles[index] * 360 / TURN, color: colors[index], text: textOf(index), textColor: textColorOn(colors[index]), label: name(index),
  })), state.selected, (index) => {
    state.selected = index;
    renderNet();
  });
  elements.faceName.textContent = name(state.selected);
  elements.faceColor.value = colors[state.selected];
  elements.faceColor.nextElementSibling.value = colors[state.selected].toUpperCase();
  if (document.activeElement !== elements.faceText) elements.faceText.value = textOf(state.selected);
  elements.faceTextControl.hidden = number("count") > 1;
  elements.frontButton.disabled = state.selected === state.front;
  elements.repaintButton.disabled = !Object.keys(state.colors).length && !Object.keys(state.texts).length;
}

function updateLabels() {
  finish.update();
  elements.kindPicker.querySelectorAll("button").forEach((button) => {
    button.classList.toggle("is-selected", button.dataset.value === elements.kind.value);
    button.setAttribute("aria-pressed", String(button.dataset.value === elements.kind.value));
  });
  elements.countValue.value = `${elements.count.value} 個`;
  ["fontSize", "lineWidth", "size", "shade", "glow"].forEach((name) => { elements[`${name}Value`].value = `${elements[name].value}%`; });
  ["tilt", "yaw", "perspective"].forEach((name) => { elements[`${name}Value`].value = `${elements[name].value}°`; });
  ["duration", "buildTime", "foldTime", "stagger"].forEach((name) => { elements[`${name}Value`].value = `${number(name).toFixed(1)} 秒`; });
  elements.turnsValue.value = `${elements.turns.value} 周`;
  elements.turnsControl.hidden = elements.motion.value === "faces";
  elements.shuffleButton.hidden = elements.textDirection.value !== "random";
  elements.textColorControl.hidden = elements.autoTextColor.checked;
  elements.staggerControl.hidden = number("count") < 2;
  elements.easingControl.hidden = elements.motion.value !== "faces";
  elements.buildTimeControl.hidden = !openingTime();
  elements.foldTimeControl.hidden = !closingTime();
  elements.foldOrderControl.hidden = !openingTime() && !closingTime();
  MotionPattern.syncPaletteRows([...elements.palette.children], number("colorCount"));
  elements.canvasMessage.textContent = renderer ? "" : "このブラウザではWebGLを使えないため、立体を表示できません";
  elements.canvasMessage.hidden = Boolean(renderer);
}

function updateStatus(playhead) {
  const time = playhead * finish.end();
  elements.stageStatus.textContent = time < openingTime() ? "組み立て中" : closingTime() && time > openingTime() + number("duration") + stopping().time ? "展開中" : `${state.solid?.faces.length ?? 0}面`;
}

const player = MotionToolkit.createPlayer({
  canvas,
  getDuration: finish.end,
  isReady: () => Boolean(renderer),
  render,
  finish,
  onUpdate: updateStatus,
  onControlChange: saveSettings,
  getFileBase: () => `${words().join("") || "dice"}-dice-type`,
});

function refresh() {
  updateLabels();
  updatePictures();
  renderNet();
  saveSettings();
  player.update();
  player.render();
}

[[elements.kind, "change"], [elements.faceSettings, "input"]].forEach(([control, event]) => control.addEventListener(event, () => {
  buildSolid();
  refresh();
}));
SETTING_CONTROLS.filter((name) => !["kind", "previewSpeed", "imageTime", "outputSize"].includes(name)).forEach((name) => {
  elements[name].addEventListener(elements[name].tagName === "SELECT" ? "change" : "input", refresh);
});
elements.textInput.addEventListener("input", refresh);
elements.autoTextColor.addEventListener("change", refresh);
elements.faceColor.addEventListener("input", () => {
  state.colors[state.selected] = elements.faceColor.value;
  writeFaces();
  refresh();
});
elements.faceText.addEventListener("input", () => {
  state.texts[state.selected] = elements.faceText.value;
  writeFaces();
  refresh();
});
elements.frontButton.addEventListener("click", () => {
  setFront(state.selected);
  writeFaces();
  refresh();
});
elements.repaintButton.addEventListener("click", () => {
  Object.assign(state, { colors: {}, texts: {} });
  writeFaces();
  refresh();
});
elements.shuffleButton.addEventListener("click", () => {
  state.seed = Date.now() % 2147483647;
  refresh();
  player.showToast("文字の向きをシャッフルしました");
});
elements.outputSize.addEventListener("change", () => {
  MotionToolkit.resizeOutputCanvas(canvas, elements.outputSize.value, elements.stageDimensions);
  refresh();
});
renderer?.onRestored(() => player.render());

restoreSettings();
buildSolid();
MotionToolkit.resizeOutputCanvas(canvas, elements.outputSize.value, elements.stageDimensions);
buildKindPicker();
updateLabels();
updatePictures();
player.seek(Number(elements.imageTime.value));
refresh();

MotionHistory.register({
  save: saveSettings,
  restore() {
    restoreSettings();
    MotionToolkit.resizeOutputCanvas(canvas, elements.outputSize.value, elements.stageDimensions);
    buildSolid();
    refresh();
  },
});
