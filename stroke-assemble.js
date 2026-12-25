"use strict";

const ASSEMBLE_SETTINGS_KEY = "motion-lab:stroke-assemble-settings:v1";
const SETTLED_COLOR = "#e0041d";
const SOURCE_SIZE = 1024;
const SOURCE_BASELINE = 900;
// Where applyCharacterTransform puts the middle of the frame, in stroke units.
const CHARACTER_CENTER = { x: SOURCE_SIZE / 2, y: SOURCE_BASELINE / 2 };
// Placement works on a grid of this many stroke units per cell.
const CELL_SIZE = 10;
const ANGLE_ATTEMPTS = 10;
const POSITION_ATTEMPTS = 40;
const MIN_SHRINK = 0.3;
const elements = {
  canvas: document.querySelector("#previewCanvas"),
  character: document.querySelector("#characterInput"),
  strokeCount: document.querySelector("#strokeCount"),
  dataStatus: document.querySelector("#dataStatus"),
  canvasMessage: document.querySelector("#canvasMessage"),
  regionSize: document.querySelector("#regionSize"),
  regionSizeValue: document.querySelector("#regionSizeValue"),
  rotation: document.querySelector("#rotation"),
  rotationValue: document.querySelector("#rotationValue"),
  scaleVariation: document.querySelector("#scaleVariation"),
  scaleVariationValue: document.querySelector("#scaleVariationValue"),
  pieceGap: document.querySelector("#pieceGap"),
  pieceGapValue: document.querySelector("#pieceGapValue"),
  grouping: document.querySelector("#grouping"),
  strokesPerPiece: document.querySelector("#strokesPerPiece"),
  strokesPerPieceValue: document.querySelector("#strokesPerPieceValue"),
  strokesPerPieceControl: document.querySelector("#strokesPerPieceControl"),
  partCount: document.querySelector("#partCount"),
  partCountValue: document.querySelector("#partCountValue"),
  partCountControl: document.querySelector("#partCountControl"),
  pieceCount: document.querySelector("#pieceCount"),
  groupGrid: document.querySelector("#groupGrid"),
  groupJoin: document.querySelector("#groupJoinButton"),
  groupSplit: document.querySelector("#groupSplitButton"),
  shuffle: document.querySelector("#shuffleButton"),
  guideOpacity: document.querySelector("#guideOpacity"),
  guideOpacityValue: document.querySelector("#guideOpacityValue"),
  inkColor: document.querySelector("#inkColor"),
  backgroundColor: document.querySelector("#backgroundColor"),
  moveDuration: document.querySelector("#moveDuration"),
  moveDurationValue: document.querySelector("#moveDurationValue"),
  settleMode: document.querySelector("#settleMode"),
  overlapTimingControls: document.querySelector("#overlapTimingControls"),
  stagger: document.querySelector("#stagger"),
  staggerValue: document.querySelector("#staggerValue"),
  returnOrder: document.querySelector("#returnOrder"),
  orderEditor: document.querySelector("#orderPickerEditor"),
  orderGrid: document.querySelector("#orderPickerGrid"),
  orderCount: document.querySelector("#orderPickerCount"),
  orderAllButton: document.querySelector("#orderPickerAllButton"),
  orderClearButton: document.querySelector("#orderPickerClearButton"),
  easing: document.querySelector("#easing"),
  outputSize: document.querySelector("#outputSize"),
  stageDimensions: document.querySelector("#stageDimensions"),
  stageStatus: document.querySelector("#stageStatus"),
  previewSpeed: document.querySelector("#previewSpeed"),
  imageTime: document.querySelector("#imageTime"),
};
const context = elements.canvas.getContext("2d");
const cellCanvas = document.createElement("canvas");
const cellContext = cellCanvas.getContext("2d", { willReadFrequently: true });

// "指定" mode: the pieces settle in the order they were clicked.
const orderPicker = MotionOrder.createOrderPicker({
  grid: elements.orderGrid,
  countLabel: elements.orderCount,
  editor: elements.orderEditor,
  onChange: () => rebuildPlacement(),
});

// The picker lists every piece by the number shown in the grouping editor.
function syncOrderPicker() {
  orderPicker.setItems(state.pieces.map((_, index) => ({ id: index, label: index + 1 })));
  orderPicker.setVisible(elements.returnOrder.value === "specified");
}
const state = {
  character: "集",
  strokes: [],
  // What moves as one: { strokes: indices, center: bounds and middle }.
  pieces: [],
  piecesKey: "",
  manualGroups: null,
  selectedStrokes: new Set(),
  // The picker drops ids it does not know, so a saved order waits for the data.
  pendingOrder: null,
  shrink: 1,
  placements: [],
  seed: Date.now(),
  loading: false,
  requestId: 0,
  controller: null,
  loadTimer: 0,
  legacyStaggerPercent: null,
  legacyDuration: 6,
};

const finish = MotionFinish.createFinish({
  getPieces: () => ({ ranks: state.pieces.map((_, index) => strokeRank(index)), interval: strokeStartInterval(), moveTime: strokeMoveTime() }),
  onChange() {
    player.reset();
    saveSettings();
    updateLabels();
    render();
  },
  seek: (seconds, thenPlay) => player.seek(seconds, thenPlay),
});

function saveSettings() {
  MotionStorage.write(ASSEMBLE_SETTINGS_KEY, {
    character: state.character,
    seed: state.seed,
    regionSize: elements.regionSize.value,
    rotation: elements.rotation.value,
    scaleVariation: elements.scaleVariation.value,
    pieceGap: elements.pieceGap.value,
    grouping: elements.grouping.value,
    partCount: elements.partCount.value,
    strokesPerPiece: elements.strokesPerPiece.value,
    manualGroups: state.manualGroups,
    guideOpacity: elements.guideOpacity.value,
    inkColor: elements.inkColor.value,
    backgroundColor: elements.backgroundColor.value,
    moveDuration: elements.moveDuration.value,
    settleMode: elements.settleMode.value,
    startInterval: elements.stagger.value,
    returnOrder: elements.returnOrder.value,
    easing: elements.easing.value,
    outputSize: elements.outputSize.value,
    previewSpeed: elements.previewSpeed.value,
    imageTime: elements.imageTime.value,
    finish: finish.values(),
    specifiedOrder: state.pendingOrder || orderPicker.getOrder(),
  });
}

function restoreSettings() {
  const settings = MotionStorage.read(ASSEMBLE_SETTINGS_KEY);
  if (!settings || typeof settings !== "object") return;
  if (typeof settings.character === "string" && MotionToolkit.graphemes(settings.character).length) {
    state.character = MotionToolkit.graphemes(settings.character)[0];
    elements.character.value = state.character;
  }
  if (Number.isFinite(Number(settings.seed))) state.seed = Number(settings.seed);
  const controls = ["regionSize", "rotation", "scaleVariation", "pieceGap", "grouping", "strokesPerPiece", "partCount", "guideOpacity", "inkColor", "backgroundColor", "moveDuration", "settleMode", "returnOrder", "easing", "outputSize", "previewSpeed", "imageTime"];
  controls.forEach((name) => MotionStorage.restoreControl(elements[name], settings[name]));
  if (Number.isFinite(Number(settings.startInterval))) {
    MotionStorage.restoreControl(elements.stagger, settings.startInterval);
  } else if (Number.isFinite(Number(settings.stagger))) {
    state.legacyStaggerPercent = Number(settings.stagger);
    state.legacyDuration = Number(settings.duration) || 6;
  }
  if (Array.isArray(settings.specifiedOrder)) {
    state.pendingOrder = settings.specifiedOrder.map(Number).filter(Number.isInteger);
  }
  finish.restore(settings, settings.duration);
  if (Array.isArray(settings.manualGroups)) state.manualGroups = settings.manualGroups.map(Number);
}

function setStatus(message, type = "loading") {
  elements.dataStatus.lastElementChild.textContent = message;
  elements.dataStatus.classList.toggle("is-ready", type === "ready");
  elements.dataStatus.classList.toggle("is-error", type === "error");
}

function setMessage(message = "") {
  elements.canvasMessage.textContent = message;
  elements.canvasMessage.hidden = !message;
}

// Strokes and pieces are compared on a coarse bitmap rather than by bounding
// box: an L-shaped stroke may tuck into another's hollow without touching it.
function rasterCells(strokes, center, angle, scale, margin) {
  const half = Math.ceil((Math.hypot(...strokesSize(strokes)) * scale / 2 + margin) / CELL_SIZE) + 1;
  const size = half * 2;
  if (cellCanvas.width < size) cellCanvas.width = cellCanvas.height = size;
  cellContext.setTransform(1, 0, 0, 1, 0, 0);
  cellContext.clearRect(0, 0, size, size);
  cellContext.translate(half, half);
  cellContext.scale(scale / CELL_SIZE, scale / CELL_SIZE);
  cellContext.rotate(angle);
  cellContext.translate(-center.x, -center.y);
  cellContext.lineJoin = "round";
  cellContext.lineWidth = Math.max(0.01, margin * 2 / scale);
  strokes.forEach((stroke) => {
    cellContext.fill(stroke.shape);
    cellContext.stroke(stroke.shape);
  });
  const { data } = cellContext.getImageData(0, 0, size, size);
  const cells = [];
  for (let index = 0; index < size * size; index += 1) {
    if (data[index * 4 + 3] > 0) cells.push([index % size - half, Math.floor(index / size) - half]);
  }
  return cells;
}

function strokesBounds(strokes) {
  const minX = Math.min(...strokes.map((stroke) => stroke.bounds.minX));
  const maxX = Math.max(...strokes.map((stroke) => stroke.bounds.maxX));
  const minY = Math.min(...strokes.map((stroke) => stroke.bounds.minY));
  const maxY = Math.max(...strokes.map((stroke) => stroke.bounds.maxY));
  return { minX, maxX, minY, maxY, x: (minX + maxX) / 2, y: (minY + maxY) / 2 };
}

function strokesSize(strokes) {
  const bounds = strokesBounds(strokes);
  return [bounds.maxX - bounds.minX, bounds.maxY - bounds.minY];
}

// The stroke data does not say which strokes form a component, so the character
// is cut in two again and again wherever it comes apart most naturally, until
// there are as many parts as requested.
function partGroups(wanted) {
  const masks = state.strokes.map((stroke) => new Set(
    rasterCells([stroke], CHARACTER_CENTER, 0, 1, 4).map(([x, y]) => y * 4096 + x),
  ));
  const touching = masks.map((mask) => masks.map((other) => [...mask].some((cell) => other.has(cell))));
  const boundsOf = (group) => strokesBounds(group.map((index) => state.strokes[index]));

  // Higher is a more believable boundary between two components.
  const scoreCut = (first, second) => {
    const a = boundsOf(first);
    const b = boundsOf(second);
    const contacts = first.reduce((sum, index) => sum + second.filter((other) => touching[index][other]).length, 0);
    const sideways = Math.max(b.minX - a.maxX, a.minX - b.maxX) / SOURCE_SIZE + 0.04;
    const stacked = Math.max(b.minY - a.maxY, a.minY - b.maxY) / SOURCE_SIZE;
    // An enclosure overlaps its contents on both axes but still never touches.
    const holds = (outer, inner) => outer.minX < inner.minX && outer.maxX > inner.maxX && outer.minY < inner.minY && outer.maxY > inner.maxY;
    // Requiring the frame to be the smaller side keeps a stroke or two inside a
    // large part from looking like the contents of one.
    const framed = (holds(a, b) && first.length <= second.length) || (holds(b, a) && second.length <= first.length);
    const apart = framed ? 0.04 : -0.08;
    const separation = Math.max(sideways, stacked, contacts ? -1 : apart);
    // Components are written one after the other, so few switches are expected.
    const inFirst = new Set(first);
    const written = [...first, ...second].sort((x, y) => x - y);
    const switches = written.filter((index, position) => position && inFirst.has(index) !== inFirst.has(written[position - 1])).length;
    const smaller = Math.min(first.length, second.length);
    return separation - contacts * 0.06 - (switches - 1) * 0.05 - (smaller === 1 ? 0.12 : 0) + smaller / written.length * 0.12;
  };

  const connectedTo = (start, group) => {
    const reached = new Set([start]);
    // A Set visits members added during the loop, which makes this a flood fill.
    for (const index of reached) group.filter((other) => touching[index][other]).forEach((other) => reached.add(other));
    return reached;
  };

  const bestCut = (group) => {
    let best = null;
    const consider = (first) => {
      const members = new Set(first);
      const second = group.filter((index) => !members.has(index));
      if (!first.length || !second.length) return;
      const score = scoreCut(first, second);
      if (!best || score > best.score) best = { score, group, parts: [first, second] };
    };
    const orders = [
      group,
      [...group].sort((a, b) => state.strokes[a].bounds.cx - state.strokes[b].bounds.cx),
      [...group].sort((a, b) => state.strokes[a].bounds.cy - state.strokes[b].bounds.cy),
    ];
    orders.forEach((order) => order.forEach((_, count) => consider(order.slice(0, count))));
    group.forEach((index) => consider([...connectedTo(index, group)]));
    return best;
  };

  const groups = [state.strokes.map((_, index) => index)];
  while (groups.length < Math.min(wanted, state.strokes.length)) {
    const cut = groups.filter((group) => group.length > 1).map(bestCut)
      .reduce((best, candidate) => candidate.score > best.score ? candidate : best);
    groups.splice(groups.indexOf(cut.group), 1, ...cut.parts);
  }
  return groups;
}

function strokeGroups() {
  const all = state.strokes.map((_, index) => index);
  const mode = elements.grouping.value;
  if (mode === "count") {
    const size = Number(elements.strokesPerPiece.value);
    return all.filter((index) => index % size === 0).map((index) => all.slice(index, index + size));
  }
  if (mode === "part") return partGroups(Number(elements.partCount.value));
  if (mode === "manual" && state.manualGroups?.length === all.length) {
    const groups = new Map();
    state.manualGroups.forEach((id, index) => groups.set(id, [...(groups.get(id) || []), index]));
    return [...groups.values()];
  }
  return all.map((index) => [index]);
}

function buildPieces() {
  const groups = strokeGroups()
    .map((group) => [...group].sort((a, b) => a - b))
    .sort((a, b) => a[0] - b[0]);
  const key = JSON.stringify(groups);
  state.pieces = groups.map((strokes) => ({ strokes, center: strokesBounds(strokes.map((index) => state.strokes[index])) }));
  // An order picked for other pieces means nothing for these ones.
  if (state.piecesKey && state.piecesKey !== key) orderPicker.setOrder([]);
  state.piecesKey = key;
  syncOrderPicker();
  renderGroupEditor();
}

// Places every piece without touching any other, or returns null when this
// size leaves no room. Bigger pieces go first while there is still space.
function tryPlacements(shrink, area) {
  const random = MotionToolkit.seededRandom(state.seed + MotionToolkit.hashSeed(state.character));
  const maxRotation = Number(elements.rotation.value) * Math.PI / 180;
  const variation = Number(elements.scaleVariation.value) / 100;
  const gap = Number(elements.pieceGap.value);
  const occupied = new Uint8Array(area.columns * area.rows);
  const placements = new Array(state.pieces.length);
  const placedCenters = [];
  const areaOf = ({ center }) => (center.maxX - center.minX) * (center.maxY - center.minY);
  const order = state.pieces.map((_, index) => index).sort((a, b) => areaOf(state.pieces[b]) - areaOf(state.pieces[a]));

  for (const index of order) {
    const { center } = state.pieces[index];
    const strokes = state.pieces[index].strokes.map((stroke) => state.strokes[stroke]);
    const scale = shrink * (1 + MotionToolkit.lerp(-variation, variation, random()));
    let best = null;
    for (let turn = 0; turn < ANGLE_ATTEMPTS && !(best && turn >= ANGLE_ATTEMPTS / 2); turn += 1) {
      const angle = MotionToolkit.lerp(-maxRotation, maxRotation, random());
      const cells = rasterCells(strokes, center, angle, scale, gap);
      const left = -Math.min(...cells.map(([x]) => x));
      const right = area.columns - 1 - Math.max(...cells.map(([x]) => x));
      const top = -Math.min(...cells.map(([, y]) => y));
      const bottom = area.rows - 1 - Math.max(...cells.map(([, y]) => y));
      if (left > right || top > bottom) continue;
      for (let attempt = 0; attempt < POSITION_ATTEMPTS; attempt += 1) {
        const column = Math.round(MotionToolkit.lerp(left, right, random()));
        const row = Math.round(MotionToolkit.lerp(top, bottom, random()));
        if (cells.some(([x, y]) => occupied[(row + y) * area.columns + column + x])) continue;
        // Among the free spots, prefer the one furthest from its neighbours.
        const room = Math.min(area.columns, ...placedCenters.map(([x, y]) => Math.hypot(x - column, y - row)));
        if (!best || room > best.room) best = { column, row, angle, room };
      }
    }
    if (!best) return null;
    rasterCells(strokes, center, best.angle, scale, 0)
      .forEach(([x, y]) => { occupied[(best.row + y) * area.columns + best.column + x] = 1; });
    placedCenters.push([best.column, best.row]);
    placements[index] = {
      dx: area.left + best.column * CELL_SIZE - center.x,
      dy: area.top + best.row * CELL_SIZE - center.y,
      angle: best.angle,
      scale,
    };
  }
  return placements;
}

// One cell per piece, each scaled to stay inside it at any angle. Only reached
// when random placement fails at every size.
function gridPlacements(area) {
  const width = area.columns * CELL_SIZE;
  const height = area.rows * CELL_SIZE;
  const columns = Math.ceil(Math.sqrt(state.pieces.length * width / height));
  const rows = Math.ceil(state.pieces.length / columns);
  const cell = Math.min(width / columns, height / rows);
  return state.pieces.map(({ center }, index) => ({
    dx: area.left + (index % columns + 0.5) * width / columns - center.x,
    dy: area.top + (Math.floor(index / columns) + 0.5) * height / rows - center.y,
    angle: 0,
    scale: Math.min(1, cell * 0.9 / Math.hypot(center.maxX - center.minX, center.maxY - center.minY, 1)),
  }));
}

function buildPlacements() {
  if (!state.pieces.length) {
    state.placements = [];
    return;
  }
  // The whole frame is available, so wide outputs spread the pieces sideways.
  const region = Number(elements.regionSize.value) / 100;
  const unit = characterScale();
  const columns = Math.floor(elements.canvas.width / unit * region / CELL_SIZE);
  const rows = Math.floor(elements.canvas.height / unit * region / CELL_SIZE);
  const area = {
    columns,
    rows,
    left: CHARACTER_CENTER.x - columns * CELL_SIZE / 2,
    top: CHARACTER_CENTER.y - rows * CELL_SIZE / 2,
  };
  let placements = null;
  let shrink = 1;
  while (!placements && shrink > MIN_SHRINK) {
    placements = tryPlacements(shrink, area);
    if (!placements) shrink *= 0.9;
  }
  state.placements = placements || gridPlacements(area);
  state.shrink = placements ? shrink : Math.min(...state.placements.map((placement) => placement.scale));
  const random = MotionToolkit.seededRandom(state.seed ^ 0x5bd1e995);
  const ranks = state.pieces.map((_, index) => index);
  for (let index = ranks.length - 1; index > 0; index -= 1) {
    const swap = Math.floor(random() * (index + 1));
    [ranks[index], ranks[swap]] = [ranks[swap], ranks[index]];
  }
  state.placements.forEach((placement, index) => { placement.randomRank = ranks[index]; });
  const shrunk = state.shrink < 0.995 ? `（収めるため${Math.round(state.shrink * 100)}%に縮小）` : "";
  setStatus(`${state.pieces.length}個を重ならないように配置${shrunk}`, "ready");
}

function pieceColor(index) {
  return `hsl(${(index * 137.5 + 262) % 360} 62% 42%)`;
}

// Each button is a tiny drawing of its stroke, because a stroke number alone
// tells nobody which stroke it is.
function renderGroupEditor() {
  const pieceOf = new Map(state.pieces.flatMap(({ strokes }, piece) => strokes.map((stroke) => [stroke, piece])));
  elements.groupGrid.replaceChildren(...state.strokes.map((stroke, index) => {
    const piece = pieceOf.get(index);
    const button = document.createElement("button");
    button.type = "button";
    button.style.setProperty("--piece-color", pieceColor(piece));
    button.classList.toggle("is-selected", state.selectedStrokes.has(index));
    button.setAttribute("aria-pressed", String(state.selectedStrokes.has(index)));
    button.setAttribute("aria-label", `${index + 1}画目（まとまり${piece + 1}）`);
    const drawing = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    drawing.setAttribute("viewBox", "0 -900 1024 1024");
    state.strokes.forEach((other, otherIndex) => {
      const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
      path.setAttribute("d", other.path);
      path.setAttribute("transform", "scale(1 -1)");
      if (otherIndex === index) path.setAttribute("class", "is-own");
      drawing.append(path);
    });
    const badge = document.createElement("small");
    badge.textContent = String(piece + 1);
    button.append(drawing, badge);
    button.addEventListener("click", () => {
      if (!state.selectedStrokes.delete(index)) state.selectedStrokes.add(index);
      renderGroupEditor();
    });
    return button;
  }));
  elements.pieceCount.value = state.pieces.length ? `${state.pieces.length} 個` : "—";
  elements.groupJoin.disabled = state.selectedStrokes.size < 2;
  elements.groupSplit.disabled = state.selectedStrokes.size < 1;
}

function regroupSelection(join) {
  const ids = new Array(state.strokes.length);
  state.pieces.forEach(({ strokes }, piece) => strokes.forEach((stroke) => { ids[stroke] = piece; }));
  let next = state.pieces.length;
  state.selectedStrokes.forEach((stroke) => {
    ids[stroke] = next;
    if (!join) next += 1;
  });
  state.manualGroups = ids;
  state.selectedStrokes.clear();
  elements.grouping.value = "manual";
  rebuildPieces();
}

function characterScale() {
  return Math.min(elements.canvas.width, elements.canvas.height) * 0.91 / SOURCE_SIZE;
}

function applyCharacterTransform(ctx) {
  const width = elements.canvas.width;
  const height = elements.canvas.height;
  const scale = characterScale();
  const x = width / 2 - SOURCE_SIZE * scale / 2;
  const y = height / 2 + SOURCE_BASELINE * scale / 2;
  ctx.setTransform(scale, 0, 0, -scale, x, y);
}

function strokeRank(index) {
  const mode = elements.returnOrder.value;
  if (mode === "random") return state.placements[index].randomRank;
  if (mode === "stroke") return index;
  if (mode === "reverse") return state.pieces.length - 1 - index;
  if (mode === "specified") return orderPicker.ranks().get(index) ?? index;
  return 0;
}

// One at a time means a piece has landed before the next one leaves.
function strokeMoveLimit() {
  return elements.settleMode.value === "sequential" && elements.returnOrder.value !== "simultaneous"
    ? Math.max(0.02, Number(elements.stagger.value))
    : 6;
}

function strokeMoveTime() {
  return MotionToolkit.clamp(Number(elements.moveDuration.value), 0.02, strokeMoveLimit());
}

function strokeStartInterval() {
  if (elements.returnOrder.value === "simultaneous" || state.pieces.length <= 1) return 0;
  return Number(elements.stagger.value);
}

function syncStrokeStartIntervalLimit() {
  elements.stagger.max = "20";
  elements.stagger.value = String(MotionToolkit.clamp(Number(elements.stagger.value) || 0, 0, 20));
}

function migrateLegacyStartInterval() {
  if (state.legacyStaggerPercent === null || state.pieces.length <= 1) return;
  if (elements.settleMode.value === "sequential" && elements.returnOrder.value !== "simultaneous") {
    elements.stagger.value = String(strokeMoveTime());
    state.legacyStaggerPercent = null;
    return;
  }
  const total = state.legacyDuration;
  const moveTime = strokeMoveTime();
  const startWindow = Math.max(0, total - moveTime) * state.legacyStaggerPercent / 100;
  elements.stagger.value = String(startWindow / (state.pieces.length - 1));
  state.legacyStaggerPercent = null;
}

function strokeLocalProgress(index, progress) {
  const moveTime = strokeMoveTime();
  const delay = finish.delay(strokeRank(index));
  return MotionToolkit.clamp((progress * finish.end() - delay) / moveTime, 0, 1);
}

function strokeAmount(index, progress) {
  const local = strokeLocalProgress(index, progress);
  return MotionToolkit.ease(local, elements.easing.value);
}

function drawPiece({ strokes, center }, placement, amount, alpha = 1, color = elements.inkColor.value) {
  context.save();
  applyCharacterTransform(context);
  context.globalAlpha = alpha;
  context.fillStyle = color;
  const dx = MotionToolkit.lerp(placement.dx, 0, amount);
  const dy = MotionToolkit.lerp(placement.dy, 0, amount);
  const angle = MotionToolkit.lerp(placement.angle, 0, amount);
  const scale = MotionToolkit.lerp(placement.scale, 1, amount);
  context.translate(center.x + dx, center.y + dy);
  context.rotate(angle);
  context.scale(scale, scale);
  context.translate(-center.x, -center.y);
  strokes.forEach((index) => context.fill(state.strokes[index].shape));
  context.restore();
}

let player = null;

function render(progress = player?.state.playhead || 0) {
  context.save();
  context.setTransform(1, 0, 0, 1, 0, 0);
  context.globalAlpha = 1;
  context.fillStyle = elements.backgroundColor.value;
  context.fillRect(0, 0, elements.canvas.width, elements.canvas.height);
  if (state.placements.length) {
    const guide = Number(elements.guideOpacity.value) / 100;
    if (guide > 0) state.pieces.forEach((piece) => drawPiece(piece, { dx: 0, dy: 0, angle: 0, scale: 1 }, 1, guide));
    state.pieces.forEach((piece, index) => {
      const amount = strokeAmount(index, progress);
      drawPiece(piece, state.placements[index], amount, 1, amount >= 0.999 ? SETTLED_COLOR : elements.inkColor.value);
    });
  }
  context.restore();
}

function updateLabels(progress = player?.state.playhead || 0) {
  finish.update();
  elements.regionSizeValue.value = `${elements.regionSize.value}%`;
  elements.rotationValue.value = `${elements.rotation.value}°`;
  elements.scaleVariationValue.value = `${elements.scaleVariation.value}%`;
  elements.pieceGapValue.value = `${elements.pieceGap.value}`;
  elements.strokesPerPieceValue.value = `${elements.strokesPerPiece.value} 画`;
  elements.partCountValue.value = `${elements.partCount.value} 個`;
  elements.partCountControl.hidden = elements.grouping.value !== "part";
  elements.strokesPerPieceControl.hidden = elements.grouping.value !== "count";
  elements.guideOpacityValue.value = `${elements.guideOpacity.value}%`;
  elements.moveDuration.max = String(strokeMoveLimit());
  if (Number(elements.moveDuration.value) > Number(elements.moveDuration.max)) elements.moveDuration.value = elements.moveDuration.max;
  syncStrokeStartIntervalLimit();
  const moveTime = strokeMoveTime();
  elements.moveDurationValue.value = `${moveTime.toFixed(moveTime < 0.1 ? 2 : 1)} 秒 / ${Math.round(moveTime * 60)}f`;
  const interval = strokeStartInterval();
  if (elements.returnOrder.value === "simultaneous") elements.staggerValue.value = "同時";
  else elements.staggerValue.value = `${interval.toFixed(2)}秒 / ${Math.round(interval * 60)}f`;
  elements.stagger.disabled = elements.returnOrder.value === "simultaneous";
  elements.overlapTimingControls.hidden = false;
  document.querySelectorAll('.color-control input[type="color"]').forEach((input) => { input.nextElementSibling.value = input.value.toUpperCase(); });
  const fixed = state.pieces.filter((_, index) => strokeAmount(index, progress) >= 0.999).length;
  elements.stageStatus.textContent = state.loading ? "画データを読み込み中" : state.strokes.length ? `${fixed} / ${state.pieces.length}個 確定` : "画データなし";
  elements.strokeCount.value = state.strokes.length ? `${state.strokes.length} 画` : "— 画";
}

player = MotionToolkit.createPlayer({
  canvas: elements.canvas,
  getDuration: () => finish.end(),
  finish,
  isReady: () => state.strokes.length && !state.loading,
  render,
  onUpdate: updateLabels,
  onControlChange: saveSettings,
  getFileBase: () => `${state.character}-stroke-assemble`,
});

function clearStrokes() {
  state.strokes = [];
  state.pieces = [];
  state.piecesKey = "";
  state.placements = [];
  state.selectedStrokes.clear();
  renderGroupEditor();
}

async function loadCharacter(character) {
  const requestId = ++state.requestId;
  state.controller?.abort();
  state.controller = new AbortController();
  state.loading = true;
  clearStrokes();
  player.reset();
  setStatus("日本語用の画データを読み込み中");
  setMessage("漢字の画データを読み込んでいます…");
  try {
    const parsed = KanjiMotionData.parse(await KanjiMotionData.fetchCharacter(character, state.controller.signal));
    if (requestId !== state.requestId) return;
    state.strokes = parsed.strokes;
    state.loading = false;
    buildPieces();
    if (state.pendingOrder) orderPicker.setOrder(state.pendingOrder);
    state.pendingOrder = null;
    buildPlacements();
    migrateLegacyStartInterval();
    syncStrokeStartIntervalLimit();
    setMessage();
    saveSettings();
    player.update();
    render();
  } catch (error) {
    if (error.name === "AbortError" || requestId !== state.requestId) return;
    state.loading = false;
    setStatus("画データを取得できません", "error");
    setMessage("この文字の画データを取得できませんでした。漢字1文字とネット接続を確認してください。");
    player.update();
    render();
  }
}

function rebuildPlacement() {
  buildPlacements();
  player.reset();
  saveSettings();
  updateLabels();
  render();
}

function rebuildPieces() {
  buildPieces();
  rebuildPlacement();
}

elements.character.addEventListener("input", (event) => {
  // Cutting the text mid-conversion would cancel the IME.
  if (event.isComposing) return;
  changeCharacter();
});
elements.character.addEventListener("compositionend", changeCharacter);

function changeCharacter() {
  const [character = ""] = MotionToolkit.graphemes(elements.character.value);
  elements.character.value = character;
  state.character = character;
  clearTimeout(state.loadTimer);
  state.controller?.abort();
  clearStrokes();
  state.manualGroups = null;
  state.pendingOrder = null;
  player.reset();
  saveSettings();
  if (!character) {
    state.loading = false;
    setStatus("漢字を1文字入力してください", "error");
    setMessage("左の欄に漢字を1文字入力してください。");
    player.update();
    return;
  }
  state.seed = Date.now();
  state.loadTimer = window.setTimeout(() => loadCharacter(character), 220);
}

[elements.regionSize, elements.rotation, elements.scaleVariation, elements.pieceGap]
  .forEach((control) => control.addEventListener("input", rebuildPlacement));
[elements.grouping, elements.strokesPerPiece, elements.partCount].forEach((control) => control.addEventListener("input", rebuildPieces));
elements.groupJoin.addEventListener("click", () => regroupSelection(true));
elements.groupSplit.addEventListener("click", () => regroupSelection(false));
elements.shuffle.addEventListener("click", () => {
  state.seed = Date.now();
  rebuildPlacement();
  player.showToast("初期配置をシャッフルしました");
});
[elements.guideOpacity, elements.moveDuration, elements.stagger].forEach((control) => control.addEventListener("input", () => {
  player.reset();
  saveSettings();
  updateLabels();
  render();
}));
[elements.settleMode, elements.returnOrder, elements.easing].forEach((control) => control.addEventListener("change", () => {
  syncOrderPicker();
  player.reset();
  saveSettings();
  updateLabels();
  render();
}));
elements.orderAllButton.addEventListener("click", () => orderPicker.selectAll());
elements.orderClearButton.addEventListener("click", () => orderPicker.clear());
document.querySelectorAll('.color-control input[type="color"]').forEach((input) => input.addEventListener("input", () => { saveSettings(); updateLabels(); render(); }));
elements.outputSize.addEventListener("change", () => {
  MotionToolkit.resizeOutputCanvas(elements.canvas, elements.outputSize.value, elements.stageDimensions, 800, 800);
  rebuildPlacement();
});

(async function init() {
  restoreSettings();
  MotionToolkit.resizeOutputCanvas(elements.canvas, elements.outputSize.value, elements.stageDimensions, 800, 800);
  updateLabels();
  render();
  await loadCharacter(state.character);
})();
