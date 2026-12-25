"use strict";

const TWIST_CUBE_SETTINGS_KEY = "motion-lab:twist-cube-settings:v1";
const TURN = Math.PI * 2;
const { multiply, axisAngle, rotate, add, scale, IDENTITY } = SolidMesh;

const element = (id) => document.querySelector(`#${id}`);
const elements = Object.fromEntries([
  "grid", "gridPicker", "textInput", "textCount", "fontStyle", "fontSize", "fontSizeValue", "autoTextColor", "textColor", "textColorControl",
  "net", "faceName", "faceColor", "frontColor", "rightColor", "topColor", "backColor", "leftColor", "bottomColor", "bodyColor", "stickerGap", "stickerGapValue", "stickerRadius", "stickerRadiusValue",
  "backgroundColor", "size", "sizeValue", "tilt", "tiltValue", "yaw", "yawValue", "perspective", "perspectiveValue", "shade", "shadeValue", "glow", "glowValue",
  "moveCount", "moveCountValue", "moveTime", "moveTimeValue", "moveInterval", "moveIntervalValue", "easing", "turns", "turnsValue", "shuffleButton",
  "previewSpeed", "imageTime", "outputSize", "stageStatus", "stageDimensions", "canvasMessage",
].map((id) => [id, element(id)]));
const canvas = element("previewCanvas");
const context = canvas.getContext("2d");
const renderer = SolidMesh.createRenderer();
const cube = SolidMesh.buildSolid("cube");
// In the order the sentence fills them: the three sides in view come first.
const SIDES = [["front", "正面", [0, 0, 1]], ["right", "右", [1, 0, 0]], ["top", "上", [0, 1, 0]], ["left", "左", [-1, 0, 0]], ["bottom", "下", [0, -1, 0]], ["back", "うしろ", [0, 0, -1]]]
  .map(([name, label, normal]) => ({ name, label, face: cube.faces.findIndex((face) => face.normal.every((value, axis) => Math.abs(value - normal[axis]) < 1e-6)) }));
const net = SolidMesh.netLayout(cube, SIDES[0].face);
const state = { seed: 20261225, selected: SIDES[0].face, cubies: [], moves: [], stages: [], picture: { canvas: document.createElement("canvas"), version: 0 }, pictureKey: "" };

const SETTING_CONTROLS = ["grid", "fontStyle", "fontSize", "textColor", "frontColor", "rightColor", "topColor", "backColor", "leftColor", "bottomColor", "bodyColor", "stickerGap", "stickerRadius",
  "backgroundColor", "size", "tilt", "yaw", "perspective", "shade", "glow", "moveCount", "moveTime", "moveInterval", "easing", "turns", "previewSpeed", "imageTime", "outputSize"];

const number = (name) => Number(elements[name].value);
const stepTime = () => number("moveTime") + number("moveInterval");

const finish = MotionFinish.createFinish({
  getPlan: () => ({ end: number("moveCount") * stepTime() }),
  onChange: () => refresh(),
  seek: (time, thenPlay) => player.seek(time, thenPlay),
});

function saveSettings() {
  const settings = { text: elements.textInput.value, autoTextColor: elements.autoTextColor.checked, seed: state.seed, finish: finish.values() };
  SETTING_CONTROLS.forEach((name) => { settings[name] = elements[name].value; });
  MotionStorage.write(TWIST_CUBE_SETTINGS_KEY, settings);
}

function restoreSettings() {
  const settings = MotionStorage.read(TWIST_CUBE_SETTINGS_KEY);
  if (!settings || typeof settings !== "object") return;
  SETTING_CONTROLS.forEach((name) => MotionStorage.restoreControl(elements[name], settings[name]));
  if (typeof settings.text === "string") elements.textInput.value = settings.text;
  if (typeof settings.autoTextColor === "boolean") elements.autoTextColor.checked = settings.autoTextColor;
  if (Number.isFinite(settings.seed)) state.seed = settings.seed;
  finish.restore(settings);
}

// --- the cube -------------------------------------------------------------------------

const characters = () => MotionToolkit.graphemes(elements.textInput.value.replace(/\s/g, ""));
const sideOf = (face) => SIDES.findIndex((side) => side.face === face);
const colorOf = (face) => elements[`${SIDES[sideOf(face)].name}Color`].value;
const textColorOn = (color) => (elements.autoTextColor.checked ? SolidMesh.readableOn(color) : elements.textColor.value);

// The small cubes on the outside, each with six squares: a sticker where the
// square lies on the outside of the solved cube, bare plastic elsewhere.
function buildCubies() {
  const grid = number("grid");
  const half = 1 / grid;
  const middle = (index) => (index * 2 + 1) * half - 1;
  const outside = (index) => index === 0 || index === grid - 1;
  state.cubies = [];
  for (let x = 0; x < grid; x += 1) {
    for (let y = 0; y < grid; y += 1) {
      for (let z = 0; z < grid; z += 1) {
        if (![x, y, z].some(outside)) continue;
        const center = [middle(x), middle(y), middle(z)];
        const squares = cube.faces.map((face, index) => {
          const spot = add(center, scale(face.normal, half));
          const along = (axis) => spot[0] * axis[0] + spot[1] * axis[1] + spot[2] * axis[2];
          const corner = (right, up) => add(spot, add(scale(face.right, right * half), scale(face.up, up * half)));
          const column = Math.round((along(face.right) + 1) / half / 2 - 0.5);
          const row = Math.round((1 - along(face.up)) / half / 2 - 0.5);
          return {
            normal: face.normal,
            points: [corner(-1, -1), corner(1, -1), corner(1, 1), corner(-1, 1)],
            cell: along(face.normal) > 1 - 1e-6 ? sideOf(index) * grid * grid + row * grid + column : null,
          };
        });
        state.cubies.push({ center, squares });
      }
    }
  }
}

// Scrambles the solved cube and keeps every stage on the way. The clip walks the
// stages backwards, so it always ends solved.
function buildMoves() {
  const grid = number("grid");
  const random = MotionToolkit.seededRandom(state.seed + grid * 977);
  const layer = (point, axis) => Math.round((point[axis] + 1) * grid / 2 - 0.5);
  let turns = state.cubies.map(() => IDENTITY);
  state.moves = [];
  state.stages = [turns];
  for (let index = 0; index < number("moveCount"); index += 1) {
    const last = state.moves.at(-1);
    let axis = Math.floor(random() * 3);
    // The same axis twice in a row could undo what was just done.
    if (last?.axis === axis) axis = (axis + 1 + Math.floor(random() * 2)) % 3;
    const slice = Math.floor(random() * grid);
    const angle = (random() < 0.5 ? -1 : 1) * TURN / 4;
    const direction = [0, 1, 2].map((value) => Number(value === axis));
    const moving = new Set(state.cubies.flatMap(({ center }, cubie) => (layer(rotate(turns[cubie], center), axis) === slice ? [cubie] : [])));
    const quarter = axisAngle(direction, angle);
    turns = turns.map((turn, cubie) => (moving.has(cubie) ? multiply(quarter, turn) : turn));
    state.moves.push({ axis, direction, angle, moving });
    state.stages.push(turns);
  }
}

function fontFamily() {
  return elements.fontStyle.value === "serif" ? '"Yu Mincho", "Hiragino Mincho ProN", "Noto Serif JP", serif' : '"Yu Gothic", "Hiragino Sans", "Noto Sans JP", sans-serif';
}

function updatePicture() {
  const cells = number("grid") ** 2;
  const text = characters();
  const colors = SIDES.map((side) => colorOf(side.face));
  const key = JSON.stringify([cells, text, colors, colors.map(textColorOn), fontFamily(), number("fontSize"), elements.bodyColor.value, number("stickerGap"), number("stickerRadius")]);
  if (key === state.pictureKey) return;
  state.pictureKey = key;
  state.picture.version += 1;
  // The last cell is bare plastic.
  state.picture.uv = SolidMesh.drawAtlas(state.picture.canvas, cells * 6 + 1, cells > 9 ? 4096 : 2048, (target, index, cell) => {
    target.fillStyle = elements.bodyColor.value;
    target.fillRect(-cell / 2, -cell / 2, cell, cell);
    if (index === cells * 6) return;
    const color = colors[Math.floor(index / cells)];
    const width = cell * 0.92 * (1 - number("stickerGap") / 100);
    MotionToolkit.roundedRectPath(target, -width / 2, -width / 2, width, width, width / 2 * number("stickerRadius") / 100);
    target.fillStyle = color;
    target.fill();
    SolidMesh.drawText(target, text[index], { family: fontFamily(), color: textColorOn(color), size: width * 0.78 * number("fontSize") / 100, width });
  });
}

// --- drawing ---------------------------------------------------------------------------

function render(playhead) {
  const time = playhead * finish.end();
  const total = state.moves.length;
  const step = Math.min(total, Math.floor(time / stepTime() + 1e-6));
  // The pause comes before each twist, so the last one ends the clip.
  const local = MotionToolkit.clamp((time - step * stepTime() - number("moveInterval")) / number("moveTime"), 0, 1);
  const move = state.moves[total - step - 1];
  const turns = state.stages[Math.max(0, total - step - 1)];
  const partial = move && axisAngle(move.direction, move.angle * (1 - MotionToolkit.ease(local, elements.easing.value)));

  const left = (1 - playhead) ** 2 * number("turns") * TURN;
  const view = multiply(axisAngle([1, 0, 0], number("tilt") * Math.PI / 180), axisAngle([0, 1, 0], number("yaw") * Math.PI / 180 - left));
  const size = 0.88 / Math.sqrt(3) * number("size") / 100;
  const { picture } = state;
  const bare = number("grid") ** 2 * 6;
  const polygons = state.cubies.flatMap(({ squares }, cubie) => {
    const turn = multiply(view, partial && move.moving.has(cubie) ? multiply(partial, turns[cubie]) : turns[cubie]);
    return squares.map(({ points, normal, cell }) => ({
      points: points.map((point) => scale(rotate(turn, point), size)),
      normal: rotate(turn, normal),
      uv: [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([x, y]) => picture.uv(cell ?? bare, x, y)),
    }));
  });
  context.fillStyle = elements.backgroundColor.value;
  context.fillRect(0, 0, canvas.width, canvas.height);
  const image = renderer?.render({ width: canvas.width, height: canvas.height, fieldOfView: number("perspective"), shade: number("shade") / 100, solids: [{ picture, polygons }] });
  if (image) MotionPattern.drawWithGlow(context, image, number("glow") / 100);
}

// --- panel -----------------------------------------------------------------------------

function buildGridPicker() {
  elements.gridPicker.replaceChildren(...[...elements.grid.options].map(({ value }) => {
    const count = Number(value);
    const cell = 24 / count;
    const squares = Array.from({ length: count * count }, (_, index) => `<rect x="${index % count * cell + 0.8}" y="${Math.floor(index / count) * cell + 0.8}" width="${cell - 1.6}" height="${cell - 1.6}" rx="1" />`);
    const button = document.createElement("button");
    button.type = "button";
    button.dataset.value = value;
    button.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${squares.join("")}</svg><span>${value} × ${value}</span>`;
    button.addEventListener("click", () => {
      elements.grid.value = value;
      elements.grid.dispatchEvent(new Event("change", { bubbles: true }));
    });
    return button;
  }));
}

function renderNet() {
  const cells = number("grid") ** 2;
  const text = characters();
  SolidMesh.renderNet(elements.net, net.map((face, index) => {
    const side = sideOf(index);
    const color = colorOf(index);
    const own = text.slice(side * cells, (side + 1) * cells).join("");
    return { ...face, color, text: SIDES[side].label, textColor: textColorOn(color), label: `${SIDES[side].label}の面${own ? `「${own}」` : ""}` };
  }), state.selected, (index) => {
    state.selected = index;
    renderNet();
  });
  elements.faceName.textContent = `${SIDES[sideOf(state.selected)].label}の色`;
  elements.faceColor.value = colorOf(state.selected);
  elements.faceColor.nextElementSibling.value = elements.faceColor.value.toUpperCase();
}

function updateLabels() {
  finish.update();
  elements.gridPicker.querySelectorAll("button").forEach((button) => {
    button.classList.toggle("is-selected", button.dataset.value === elements.grid.value);
    button.setAttribute("aria-pressed", String(button.dataset.value === elements.grid.value));
  });
  elements.textCount.value = `${characters().length} / ${number("grid") ** 2 * 6}`;
  ["fontSize", "stickerGap", "stickerRadius", "size", "shade", "glow"].forEach((name) => { elements[`${name}Value`].value = `${elements[name].value}%`; });
  ["tilt", "yaw", "perspective"].forEach((name) => { elements[`${name}Value`].value = `${elements[name].value}°`; });
  ["moveTime", "moveInterval"].forEach((name) => { elements[`${name}Value`].value = `${number(name).toFixed(2)} 秒`; });
  elements.moveCountValue.value = `${elements.moveCount.value} 手`;
  elements.turnsValue.value = `${elements.turns.value} 周`;
  elements.textColorControl.hidden = elements.autoTextColor.checked;
  elements.canvasMessage.textContent = renderer ? "" : "このブラウザではWebGLを使えないため、立体を表示できません";
  elements.canvasMessage.hidden = Boolean(renderer);
}

function updateStatus(playhead) {
  const total = number("moveCount");
  const done = Math.min(total, Math.floor(playhead * finish.end() / stepTime() + 1e-6));
  elements.stageStatus.textContent = done === total ? "完成" : `${done} / ${total} 手`;
}

const player = MotionToolkit.createPlayer({
  canvas,
  getDuration: finish.end,
  isReady: () => Boolean(renderer),
  render,
  finish,
  onUpdate: updateStatus,
  onControlChange: saveSettings,
  getFileBase: () => `${characters().slice(0, 12).join("") || "cube"}-twist`,
});

function refresh({ rebuild = false } = {}) {
  if (rebuild) {
    buildCubies();
    buildMoves();
  }
  updateLabels();
  updatePicture();
  renderNet();
  saveSettings();
  player.update();
  player.render();
}

SETTING_CONTROLS.filter((name) => !["previewSpeed", "imageTime", "outputSize"].includes(name)).forEach((name) => {
  elements[name].addEventListener(elements[name].tagName === "SELECT" ? "change" : "input", () => refresh({ rebuild: name === "grid" || name === "moveCount" }));
});
elements.textInput.addEventListener("input", () => refresh());
elements.autoTextColor.addEventListener("change", () => refresh());
elements.faceColor.addEventListener("input", () => {
  elements[`${SIDES[sideOf(state.selected)].name}Color`].value = elements.faceColor.value;
  refresh();
});
elements.shuffleButton.addEventListener("click", () => {
  state.seed = Date.now() % 2147483647;
  refresh({ rebuild: true });
  player.showToast("崩し方をシャッフルしました");
});
elements.outputSize.addEventListener("change", () => {
  MotionToolkit.resizeOutputCanvas(canvas, elements.outputSize.value, elements.stageDimensions);
  refresh();
});
renderer?.onRestored(() => player.render());

restoreSettings();
MotionToolkit.resizeOutputCanvas(canvas, elements.outputSize.value, elements.stageDimensions);
buildGridPicker();
buildCubies();
buildMoves();
updateLabels();
updatePicture();
player.seek(Number(elements.imageTime.value));
refresh();
