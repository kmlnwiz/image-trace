"use strict";

const TWIST_CUBE_SETTINGS_KEY = "motion-lab:twist-cube-settings:v1";
const TURN = Math.PI * 2;
const { multiply, axisAngle, rotate, add, scale, IDENTITY } = SolidMesh;

const element = (id) => document.querySelector(`#${id}`);
const elements = Object.fromEntries([
  "grid", "gridPicker", "textInput", "textCount", "fontStyle", "fontSize", "fontSizeValue", "autoTextColor", "textColor", "textColorControl",
  "net", "faceName", "faceColor", "frontColor", "rightColor", "topColor", "backColor", "leftColor", "bottomColor", "bodyColor", "stickerGap", "stickerGapValue", "grooveDepth", "grooveDepthValue", "stickerRadius", "stickerRadiusValue",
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

const SETTING_CONTROLS = ["grid", "fontStyle", "fontSize", "textColor", "frontColor", "rightColor", "topColor", "backColor", "leftColor", "bottomColor", "bodyColor", "stickerGap", "grooveDepth", "stickerRadius",
  "backgroundColor", "size", "tilt", "yaw", "perspective", "shade", "glow", "moveCount", "moveTime", "moveInterval", "easing", "turns", "previewSpeed", "imageTime", "outputSize"];

// These change the shape or the moves; the rest only repaints.
const REBUILDING_CONTROLS = ["grid", "moveCount", "stickerGap", "grooveDepth", "stickerRadius"];
const CORNER_STEPS = 6;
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

// The outline of a coloured side, counterclockwise from the bottom left. `sides`
// are the reaches down, right, up and left. Where two grooves cross, the corner
// between them is rounded; one on the edge of the whole cube stays sharp.
function sideOutline(sides, grooved) {
  return [[-1, -1], [1, -1], [1, 1], [-1, 1]].flatMap(([x, y], corner) => {
    const before = (corner + 3) % 4;
    const [across, along] = corner % 2 ? [sides[before], sides[corner]].reverse() : [sides[before], sides[corner]];
    const radius = grooved[before] && grooved[corner] ? across * number("stickerRadius") / 100 : 0;
    if (!radius) return [{ x: x * across, y: y * along, wall: grooved[corner] }];
    return Array.from({ length: CORNER_STEPS + 1 }, (_, step) => {
      const angle = (corner + 2 + step / CORNER_STEPS) * TURN / 4;
      return { x: x * (across - radius) + Math.cos(angle) * radius, y: y * (along - radius) + Math.sin(angle) * radius, wall: true };
    });
  });
}

// The groove between two blocks, where 1 is half a block: it is `depth` deep, and
// its walls lean from `foot` at the bottom to `top`, so they catch the light.
function grooveShape() {
  const depth = Math.max(0.004, number("grooveDepth") / 100 * 0.4);
  const foot = 1 - number("stickerGap") / 100;
  return { depth, foot, top: Math.max(foot * 0.5, foot - depth * 0.3) };
}

// The small cubes on the outside. Where a side lies on the outside of the solved
// cube its plastic is sunk and carries a raised colour. The colours of one block
// meet at its edges, so it reads as one piece with grooves only towards the next.
// The hidden sides stay whole, so no light falls through between two blocks.
function buildCubies() {
  const grid = number("grid");
  const half = 1 / grid;
  const middle = (index) => (index * 2 + 1) * half - 1;
  const outside = (index) => index === 0 || index === grid - 1;
  const { depth, foot, top } = grooveShape();
  const bare = grid * grid * 6;
  const groove = bare + 1;
  const dark = 1 - Math.min(1, number("grooveDepth") / 50) * 0.9;
  state.cubies = [];
  for (let x = 0; x < grid; x += 1) {
    for (let y = 0; y < grid; y += 1) {
      for (let z = 0; z < grid; z += 1) {
        if (![x, y, z].some(outside)) continue;
        const center = [middle(x), middle(y), middle(z)];
        // How far the plastic reaches along an axis direction, 1 being the full half.
        const isOutside = (direction) => center.reduce((sum, value, axis) => sum + value * direction[axis], 0) > 1 - half - 1e-6;
        const reach = (direction) => (isOutside(direction) ? 1 - depth : 1);
        const parts = cube.faces.flatMap((face, index) => {
          const along = (axis) => center[0] * axis[0] + center[1] * axis[1] + center[2] * axis[2];
          const spot = (right, up, height) => add(center, scale(add(scale(face.normal, height), add(scale(face.right, right), scale(face.up, up))), half));
          const [left, right, down, up] = [scale(face.right, -1), face.right, scale(face.up, -1), face.up].map(reach);
          const plastic = {
            normal: face.normal, cell: isOutside(face.normal) ? groove : bare, spots: [[0, 0], [0, 0], [0, 0], [0, 0]],
            points: [[-left, -down], [right, -down], [right, up], [-left, up]].map(([x, y]) => spot(x, y, reach(face.normal))),
          };
          if (!isOutside(face.normal)) return [plastic];
          const column = Math.round((along(face.right) + 1) / half / 2 - 0.5);
          const row = Math.round((1 - along(face.up)) / half / 2 - 0.5);
          const cell = sideOf(index) * grid * grid + row * grid + column;
          const directions = [scale(face.up, -1), face.right, face.up, scale(face.right, -1)];
          const grooved = directions.map((direction) => !isOutside(direction));
          const topOutline = sideOutline(grooved.map((inside) => (inside ? top : 1)), grooved);
          // On the cube's own edges the two walls of a block meet in a mitre.
          const footOutline = sideOutline(grooved.map((inside) => (inside ? foot : 1 - depth)), grooved);
          const tile = { normal: face.normal, cell, spots: topOutline.map(({ x, y }) => [x, y]), points: topOutline.map(({ x, y }) => spot(x, y, 1)) };
          const walls = topOutline.flatMap(({ x, y, wall }, start) => {
            if (!wall) return [];
            const end = (start + 1) % topOutline.length;
            const { x: nextX, y: nextY } = topOutline[end];
            const length = Math.hypot(nextX - x, nextY - y) || 1;
            // Outwards across this side of the outline, tipped up by the lean.
            const outwards = add(scale(face.right, (nextY - y) / length), scale(face.up, (x - nextX) / length));
            const tipped = add(scale(outwards, depth), scale(face.normal, foot - top));
            return [{
              normal: scale(tipped, 1 / Math.hypot(...tipped)), cell,
              // Dark at the bottom, so a narrow groove still shows on a bright side.
              lights: [dark, dark, 1, 1],
              // The colour just inside its edge, clear of the text.
              spots: Array(4).fill([(x + nextX) * 0.49, (y + nextY) * 0.49]),
              points: [spot(footOutline[start].x, footOutline[start].y, 1 - depth), spot(footOutline[end].x, footOutline[end].y, 1 - depth), spot(nextX, nextY, 1), spot(x, y, 1)],
            }];
          });
          return [plastic, tile, ...walls];
        });
        state.cubies.push({ center, parts });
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
  const key = JSON.stringify([cells, text, colors, colors.map(textColorOn), fontFamily(), number("fontSize"), elements.bodyColor.value, number("stickerGap"), number("grooveDepth")]);
  if (key === state.pictureKey) return;
  state.pictureKey = key;
  state.picture.version += 1;
  const width = grooveShape().top;
  // The last two cells are bare plastic and the darker bottom of the grooves.
  state.picture.uv = SolidMesh.drawAtlas(state.picture.canvas, cells * 6 + 2, cells > 9 ? 4096 : 2048, (target, index, cell) => {
    const color = index < cells * 6 ? colors[Math.floor(index / cells)]
      : index === cells * 6 ? elements.bodyColor.value : MotionPattern.mixHex(elements.bodyColor.value, "#000000", number("grooveDepth") / 100 * 0.6);
    target.fillStyle = color;
    target.fillRect(-cell / 2, -cell / 2, cell, cell);
    const room = cell * 0.92 * width;
    if (index < cells * 6) SolidMesh.drawText(target, text[index], { family: fontFamily(), color: textColorOn(color), size: room * 0.8 * number("fontSize") / 100, width: room * 0.96 });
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
  // Where the eye is, as the renderer places it.
  const distance = 1 / Math.tan(number("perspective") * Math.PI / 360);
  const polygons = state.cubies.flatMap(({ parts }, cubie) => {
    const turn = multiply(view, partial && move.moving.has(cubie) ? multiply(partial, turns[cubie]) : turns[cubie]);
    return parts.flatMap(({ points, normal, cell, spots, lights }) => {
      const facing = rotate(turn, normal);
      const first = scale(rotate(turn, points[0]), size);
      // More than half the parts face away; leaving them out keeps big cubes smooth.
      if (facing[0] * -first[0] + facing[1] * -first[1] + facing[2] * (distance - first[2]) <= 0) return [];
      return [{
        points: points.map((point, index) => (index ? scale(rotate(turn, point), size) : first)),
        normal: facing,
        lights,
        uv: spots.map(([x, y]) => picture.uv(cell, x, y)),
      }];
    });
  });
  MotionToolkit.paintBackground(context, elements.backgroundColor.value);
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
  ["fontSize", "stickerGap", "grooveDepth", "stickerRadius", "size", "shade", "glow"].forEach((name) => { elements[`${name}Value`].value = `${elements[name].value}%`; });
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
  elements[name].addEventListener(elements[name].tagName === "SELECT" ? "change" : "input", () => refresh({ rebuild: REBUILDING_CONTROLS.includes(name) }));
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

MotionHistory.register({
  save: saveSettings,
  restore() {
    restoreSettings();
    MotionToolkit.resizeOutputCanvas(canvas, elements.outputSize.value, elements.stageDimensions);
    refresh({ rebuild: true });
  },
});
