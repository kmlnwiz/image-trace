"use strict";

const ASSEMBLE_SETTINGS_KEY = "motion-lab:stroke-assemble-settings:v1";
const SETTLED_COLOR = "#e0041d";
const SOURCE_SIZE = 1024;
const SOURCE_BASELINE = 900;
const { CELL_SIZE, CHARACTER_CENTER, rasterCells, strokesBounds, partGroups, renderStrokeGrid, strokeColor, strokeDrawing } = KanjiStrokes;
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
  groupGrid: document.querySelector("#groupGrid"),
  groupJoin: document.querySelector("#groupJoinButton"),
  groupSplit: document.querySelector("#groupSplitButton"),
  shuffle: document.querySelector("#shuffleButton"),
  guideOpacity: document.querySelector("#guideOpacity"),
  guideOpacityValue: document.querySelector("#guideOpacityValue"),
  guideColor: document.querySelector("#guideColor"),
  inkColor: document.querySelector("#inkColor"),
  backgroundColor: document.querySelector("#backgroundColor"),
  moveDuration: document.querySelector("#moveDuration"),
  moveDurationValue: document.querySelector("#moveDurationValue"),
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

// "指定" mode: the pieces settle in the order they were clicked.
const orderPicker = MotionOrder.createOrderPicker({
  grid: elements.orderGrid,
  countLabel: elements.orderCount,
  editor: elements.orderEditor,
  onChange: () => rebuildPlacement(),
});

// The picker draws every piece in the colour it has in the grouping editor.
function syncOrderPicker() {
  orderPicker.setItems(state.pieces.map((piece, index) => ({
    id: index,
    label: `まとまり${index + 1}`,
    draw() {
      const drawing = strokeDrawing(state.strokes, piece.strokes);
      drawing.style.setProperty("--piece-color", strokeColor(index));
      return drawing;
    },
  })));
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
  legacySequential: false,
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
    guideColor: elements.guideColor.value,
    inkColor: elements.inkColor.value,
    backgroundColor: elements.backgroundColor.value,
    moveDuration: elements.moveDuration.value,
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
  const controls = ["regionSize", "rotation", "scaleVariation", "pieceGap", "grouping", "strokesPerPiece", "partCount", "guideOpacity", "guideColor", "inkColor", "backgroundColor", "moveDuration", "returnOrder", "easing", "outputSize", "previewSpeed", "imageTime"];
  controls.forEach((name) => MotionStorage.restoreControl(elements[name], settings[name]));
  if (Number.isFinite(Number(settings.startInterval))) {
    MotionStorage.restoreControl(elements.stagger, settings.startInterval);
  } else if (Number.isFinite(Number(settings.stagger))) {
    state.legacyStaggerPercent = Number(settings.stagger);
    state.legacySequential = settings.settleMode === "sequential";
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

function strokeGroups() {
  const all = state.strokes.map((_, index) => index);
  const mode = elements.grouping.value;
  if (mode === "count") {
    const size = Number(elements.strokesPerPiece.value);
    return all.filter((index) => index % size === 0).map((index) => all.slice(index, index + size));
  }
  if (mode === "part") return partGroups(state.strokes, Number(elements.partCount.value));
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

function renderGroupEditor() {
  const pieceOf = new Map(state.pieces.flatMap(({ strokes }, piece) => strokes.map((stroke) => [stroke, piece])));
  renderStrokeGrid(elements.groupGrid, state.strokes, {
    colorIndex: (index) => pieceOf.get(index),
    label: (index) => `${index + 1}画目（まとまり${pieceOf.get(index) + 1}）`,
    isSelected: (index) => state.selectedStrokes.has(index),
    onToggle(index) {
      if (!state.selectedStrokes.delete(index)) state.selectedStrokes.add(index);
      renderGroupEditor();
    },
  });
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

function strokeMoveTime() {
  return Number(elements.moveDuration.value);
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
  if (state.legacySequential && elements.returnOrder.value !== "simultaneous") {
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
  MotionToolkit.paintBackground(context, elements.backgroundColor.value);
  if (state.placements.length) {
    const guide = Number(elements.guideOpacity.value) / 100;
    if (guide > 0) state.pieces.forEach((piece) => drawPiece(piece, { dx: 0, dy: 0, angle: 0, scale: 1 }, 1, guide, elements.guideColor.value));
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
  syncStrokeStartIntervalLimit();
  const moveTime = strokeMoveTime();
  elements.moveDurationValue.value = `${moveTime.toFixed(moveTime < 0.1 ? 2 : 1)} 秒`;
  elements.staggerValue.value = `${Number(elements.stagger.value).toFixed(2)}秒`;
  elements.overlapTimingControls.hidden = elements.returnOrder.value === "simultaneous";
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
[elements.returnOrder, elements.easing].forEach((control) => control.addEventListener("change", () => {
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

MotionHistory.register({
  save: saveSettings,
  isBusy: () => state.loading,
  restore() {
    const { character } = state;
    state.manualGroups = null;
    restoreSettings();
    MotionToolkit.resizeOutputCanvas(elements.canvas, elements.outputSize.value, elements.stageDimensions, 800, 800);
    if (state.character !== character || !state.strokes.length) {
      loadCharacter(state.character);
      return;
    }
    buildPieces();
    if (state.pendingOrder) orderPicker.setOrder(state.pendingOrder);
    state.pendingOrder = null;
    buildPlacements();
    player.update();
    player.render();
  },
});
