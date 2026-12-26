"use strict";

const PUZZLE_SETTINGS_KEY = "motion-lab:slide-puzzle-settings:v1";
const FONT_ASSET_KEY = "slide-puzzle-local-font";
const OUTPUT_WIDTH = 1600;
const OUTPUT_HEIGHT = 1000;

// Emoji are the picture library: every device has them, and filled with one
// colour they become silhouettes. Whole figures read better than faces.
const SILHOUETTES = [..."🐈🐕🐇🐎🦌🐘🦒🐢🦎🐟🐬🦀🦋🦅🦆🦉🌲🌴🌵🍎🚗🚲🚀⛵🏠🎸⭐🔑", "✈️", "☂️", "✂️", "❤️"];
// Platform emoji are bitmaps around this size, so larger ones arrive blurred.
const EMOJI_BITMAP_SIZE = 136;

const elements = {
  canvas: document.querySelector("#previewCanvas"),
  canvasMessage: document.querySelector("#canvasMessage"),
  sourceMode: document.querySelector("#sourceMode"),
  textSource: document.querySelector("#textSource"),
  imageSource: document.querySelector("#imageSource"),
  textInput: document.querySelector("#textInput"),
  silhouetteSource: document.querySelector("#silhouetteSource"),
  silhouetteInput: document.querySelector("#silhouetteInput"),
  tilesSource: document.querySelector("#tilesSource"),
  tilesInput: document.querySelector("#tilesInput"),
  silhouettePicker: document.querySelector("#silhouettePicker"),
  silhouetteToggle: document.querySelector("#silhouetteToggle"),
  asSilhouette: document.querySelector("#asSilhouette"),
  imageSilhouette: document.querySelector("#imageSilhouette"),
  fontSource: document.querySelector("#fontSource"),
  inkColorRow: document.querySelector("#inkColorRow"),
  fontStyle: document.querySelector("#fontStyle"),
  fontFile: document.querySelector("#fontFile"),
  fontFileName: document.querySelector("#fontFileName"),
  fontClear: document.querySelector("#fontClearButton"),
  textColor: document.querySelector("#textColor"),
  fileInput: document.querySelector("#fileInput"),
  fileSummary: document.querySelector("#fileSummary"),
  fileName: document.querySelector("#fileName"),
  fileMeta: document.querySelector("#fileMeta"),
  imageFit: document.querySelector("#imageFit"),
  gridColumns: document.querySelector("#gridColumns"),
  gridColumnsValue: document.querySelector("#gridColumnsValue"),
  gridRows: document.querySelector("#gridRows"),
  gridRowsValue: document.querySelector("#gridRowsValue"),
  tileGap: document.querySelector("#tileGap"),
  tileGapValue: document.querySelector("#tileGapValue"),
  cornerRadius: document.querySelector("#cornerRadius"),
  cornerRadiusValue: document.querySelector("#cornerRadiusValue"),
  backgroundColor: document.querySelector("#backgroundColor"),
  holeColor: document.querySelector("#holeColor"),
  showNumbers: document.querySelector("#showNumbers"),
  holePicker: document.querySelector("#holePicker"),
  moveCount: document.querySelector("#moveCount"),
  moveCountValue: document.querySelector("#moveCountValue"),
  moveDuration: document.querySelector("#moveDuration"),
  moveDurationValue: document.querySelector("#moveDurationValue"),
  moveInterval: document.querySelector("#moveInterval"),
  moveIntervalValue: document.querySelector("#moveIntervalValue"),
  easing: document.querySelector("#easing"),
  shuffle: document.querySelector("#shuffleButton"),
  outputSize: document.querySelector("#outputSize"),
  stageDimensions: document.querySelector("#stageDimensions"),
  stageStatus: document.querySelector("#stageStatus"),
  imageTime: document.querySelector("#imageTime"),
  previewSpeed: document.querySelector("#previewSpeed"),
};

const context = elements.canvas.getContext("2d");
const fontStore = MotionFonts.createFontStore(FONT_ASSET_KEY);

const state = {
  seed: 20260814,
  holeIndex: -1,
  moves: [],
  startBoard: [],
  image: null,
  imageName: "",
  imageBytes: 0,
  localFontFamily: "",
  localFontName: "",
  lastFontStyle: "sans",
};

// The board is drawn once into this canvas and every tile then blits the slice
// of it that belongs to that tile, so a character and a photo take one path.
const sourceCanvas = document.createElement("canvas");
const sourceContext = sourceCanvas.getContext("2d", { willReadFrequently: true });

const finish = MotionFinish.createFinish({
  getPieces: () => ({ ranks: state.moves.map((_, index) => index), interval: moveInterval(), moveTime: moveTime() }),
  onChange: () => resetAndRender(),
  seek: (seconds, thenPlay) => player.seek(seconds, thenPlay),
});

function columns() {
  return Number(elements.gridColumns.value);
}

function rows() {
  return Number(elements.gridRows.value);
}

function cellCount() {
  return columns() * rows();
}

function defaultHoleIndex() {
  return cellCount() - 1;
}

function holeIndex() {
  const total = cellCount();
  return state.holeIndex >= 0 && state.holeIndex < total ? state.holeIndex : defaultHoleIndex();
}

function saveSettings() {
  MotionStorage.write(PUZZLE_SETTINGS_KEY, {
    sourceMode: elements.sourceMode.value,
    text: elements.textInput.value,
    silhouette: elements.silhouetteInput.value,
    tiles: elements.tilesInput.value,
    asSilhouette: elements.asSilhouette.checked,
    imageSilhouette: elements.imageSilhouette.checked,
    fontStyle: elements.fontStyle.value,
    localFontName: state.localFontName,
    textColor: elements.textColor.value,
    imageFit: elements.imageFit.value,
    gridColumns: elements.gridColumns.value,
    gridRows: elements.gridRows.value,
    tileGap: elements.tileGap.value,
    cornerRadius: elements.cornerRadius.value,
    backgroundColor: elements.backgroundColor.value,
    holeColor: elements.holeColor.value,
    showNumbers: elements.showNumbers.checked,
    holeIndex: holeIndex(),
    moveCount: elements.moveCount.value,
    moveDuration: elements.moveDuration.value,
    moveInterval: elements.moveInterval.value,
    easing: elements.easing.value,
    previewSpeed: elements.previewSpeed.value,
    imageTime: elements.imageTime.value,
    outputSize: elements.outputSize.value,
    finish: finish.values(),
    seed: state.seed,
  });
}

function restoreSettings() {
  const settings = MotionStorage.read(PUZZLE_SETTINGS_KEY);
  if (!settings || typeof settings !== "object") return null;
  if (typeof settings.text === "string") elements.textInput.value = settings.text;
  if (typeof settings.silhouette === "string") elements.silhouetteInput.value = settings.silhouette;
  if (typeof settings.tiles === "string") elements.tilesInput.value = settings.tiles;
  ["asSilhouette", "imageSilhouette"].forEach((name) => {
    if (typeof settings[name] === "boolean") elements[name].checked = settings[name];
  });
  ["sourceMode", "fontStyle", "textColor", "imageFit", "gridColumns", "gridRows", "tileGap", "cornerRadius",
    "backgroundColor", "holeColor", "moveCount", "moveDuration", "moveInterval", "easing",
    "previewSpeed", "imageTime", "outputSize"]
    .forEach((name) => MotionStorage.restoreControl(elements[name], settings[name]));
  if (typeof settings.showNumbers === "boolean") elements.showNumbers.checked = settings.showNumbers;
  if (Number.isInteger(settings.holeIndex)) state.holeIndex = settings.holeIndex;
  if (Number.isFinite(Number(settings.seed))) state.seed = Number(settings.seed);
  finish.restore(settings, settings.duration);
  state.lastFontStyle = elements.fontStyle.value;
  return settings;
}

function clamp(value, min, max) {
  return MotionToolkit.clamp(value, min, max);
}

// --- puzzle construction ---------------------------------------------------

function neighboursOf(position) {
  const columnCount = columns();
  const column = position % columnCount;
  const row = Math.floor(position / columnCount);
  const result = [];
  if (column > 0) result.push(position - 1);
  if (column + 1 < columnCount) result.push(position + 1);
  if (row > 0) result.push(position - columnCount);
  if (row + 1 < rows()) result.push(position + columnCount);
  return result;
}

// Scrambling by walking the hole around the board guarantees the arrangement is
// solvable, and replaying that walk backwards is the animation.
function buildPuzzle() {
  const total = cellCount();
  const hole = holeIndex();
  const board = Array.from({ length: total }, (_, index) => (index === hole ? null : index));
  const random = MotionToolkit.seededRandom(state.seed + total * 31 + hole);
  const history = [];
  let blank = hole;
  let previousBlank = -1;

  const requested = Math.min(Number(elements.moveCount.value), Number(elements.moveCount.max));
  for (let step = 0; step < requested; step += 1) {
    const neighbours = neighboursOf(blank);
    // Undoing the move just made would leave the board visibly unshuffled.
    const candidates = neighbours.filter((position) => position !== previousBlank);
    const pool = candidates.length ? candidates : neighbours;
    const target = pool[Math.floor(random() * pool.length)];
    history.push({ from: target, to: blank });
    board[blank] = board[target];
    board[target] = null;
    previousBlank = blank;
    blank = target;
  }

  // Replay the scramble backwards: that is the run from shuffled to solved.
  state.startBoard = [...board];
  const working = [...board];
  const moves = [];
  for (let index = history.length - 1; index >= 0; index -= 1) {
    const { from, to } = history[index];
    moves.push({ tile: working[to], from: to, to: from });
    working[from] = working[to];
    working[to] = null;
  }
  state.moves = moves;
}

function moveTime() {
  return Math.max(0.02, Number(elements.moveDuration.value));
}

function moveInterval() {
  // Consecutive slides both need the hole, so a gap shorter than one slide
  // would put two tiles in the same cell. The interval never dips below it.
  return Math.max(moveTime(), Number(elements.moveInterval.value));
}

// Tile positions in grid coordinates at a given time. Moves are applied in
// order, so a tile that slides more than once ends on its latest position.
function tilePositions(seconds) {
  const columnCount = columns();
  const positions = new Map();
  state.startBoard.forEach((tile, position) => {
    if (tile === null) return;
    positions.set(tile, { column: position % columnCount, row: Math.floor(position / columnCount) });
  });
  state.moves.forEach((move, index) => {
    if (move.tile === null || move.tile === undefined) return;
    const start = index * moveInterval();
    const local = clamp((seconds - start) / moveTime(), 0, 1);
    if (local <= 0) return;
    const amount = MotionToolkit.ease(local, elements.easing.value);
    const fromColumn = move.from % columnCount;
    const fromRow = Math.floor(move.from / columnCount);
    const toColumn = move.to % columnCount;
    const toRow = Math.floor(move.to / columnCount);
    positions.set(move.tile, {
      column: MotionToolkit.lerp(fromColumn, toColumn, amount),
      row: MotionToolkit.lerp(fromRow, toRow, amount),
    });
  });
  return positions;
}

function completedMoves(seconds) {
  return state.moves.filter((_, index) => seconds >= index * moveInterval() + moveTime()).length;
}

// --- drawing ---------------------------------------------------------------

function fontFamily() {
  if (state.localFontFamily) return `"${state.localFontFamily}", sans-serif`;
  if (elements.fontStyle.value === "serif") return '"Yu Mincho", "Hiragino Mincho ProN", "Noto Serif JP", serif';
  if (elements.fontStyle.value === "mono") return '"BIZ UDGothic", "MS Gothic", monospace';
  return '"Yu Gothic", "Hiragino Kaku Gothic ProN", "Noto Sans JP", sans-serif';
}

function boardRect() {
  const width = elements.canvas.width;
  const height = elements.canvas.height;
  const margin = Math.min(width, height) * 0.04;
  const cell = Math.min((width - margin * 2) / columns(), (height - margin * 2) / rows());
  const boardWidth = cell * columns();
  const boardHeight = cell * rows();
  return { x: (width - boardWidth) / 2, y: (height - boardHeight) / 2, cell, width: boardWidth, height: boardHeight };
}

// Repaints an area of the source in the ink colour. `coverageOf` turns a pixel's
// four channels into how much of it belongs to the silhouette, 0 to 255.
function fillSilhouette(x, y, width, height, coverageOf) {
  const pixels = sourceContext.getImageData(x, y, width, height);
  const { data } = pixels;
  const ink = Number.parseInt(elements.textColor.value.slice(1), 16);
  for (let index = 0; index < data.length; index += 4) {
    const coverage = coverageOf(data[index], data[index + 1], data[index + 2], data[index + 3]);
    data[index] = ink >> 16 & 255;
    data[index + 1] = ink >> 8 & 255;
    data[index + 2] = ink & 255;
    data[index + 3] = coverage;
  }
  sourceContext.putImageData(pixels, x, y);
}

function isEmoji(glyph) {
  return /\p{Extended_Pictographic}/u.test(glyph);
}

// Draws one character or emoji so that its ink, not its em box, is centred in
// and fitted to the given square.
function drawGlyph(glyph, left, top, size, silhouette) {
  const emoji = isEmoji(glyph);
  const family = emoji ? `"Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", ${fontFamily()}` : fontFamily();
  sourceContext.fillStyle = elements.textColor.value;
  sourceContext.textAlign = "left";
  sourceContext.textBaseline = "alphabetic";
  sourceContext.font = `${emoji ? 400 : 800} 200px ${family}`;
  const ink = sourceContext.measureText(glyph);
  const inkWidth = ink.actualBoundingBoxLeft + ink.actualBoundingBoxRight;
  const inkHeight = ink.actualBoundingBoxAscent + ink.actualBoundingBoxDescent;
  if (!(inkWidth > 0 && inkHeight > 0)) return;
  // Thin marks such as 一 must not be blown up to fill the square.
  const scale = Math.min(size * 0.8 / Math.max(inkWidth, inkHeight), size / 200);
  sourceContext.font = `${emoji ? 400 : 800} ${200 * scale}px ${family}`;
  sourceContext.fillText(
    glyph,
    left + size / 2 - (ink.actualBoundingBoxRight - ink.actualBoundingBoxLeft) / 2 * scale,
    top + size / 2 + (ink.actualBoundingBoxAscent - ink.actualBoundingBoxDescent) / 2 * scale,
  );
  if (!emoji || !silhouette) return;
  // Steepening the blurred edge of an enlarged bitmap gives a clean outline.
  const contrast = Math.max(1, 200 * scale / EMOJI_BITMAP_SIZE);
  fillSilhouette(Math.floor(left), Math.floor(top), Math.ceil(size), Math.ceil(size), (red, green, blue, alpha) => (alpha - 128) * contrast + 128);
}

function drawImageSilhouette(width, height) {
  const { data } = sourceContext.getImageData(0, 0, width, height);
  let clear = 0;
  for (let index = 3; index < data.length; index += 4) if (data[index] < 128) clear += 1;
  // Letterboxing also leaves clear pixels, so transparency only counts when the
  // picture itself has some.
  const scale = Math.min(width / state.image.naturalWidth, height / state.image.naturalHeight);
  const letterbox = elements.imageFit.value === "contain"
    ? width * height - state.image.naturalWidth * state.image.naturalHeight * scale * scale
    : 0;
  if (clear > letterbox + width * height * 0.01) {
    fillSilhouette(0, 0, width, height, (red, green, blue, alpha) => alpha);
    return;
  }
  const inset = elements.imageFit.value === "contain"
    ? { x: (width - state.image.naturalWidth * scale) / 2, y: (height - state.image.naturalHeight * scale) / 2 }
    : { x: 0, y: 0 };
  const corners = [[inset.x, inset.y], [width - inset.x, inset.y], [inset.x, height - inset.y], [width - inset.x, height - inset.y]]
    .map(([x, y]) => (clamp(Math.round(y), 2 + Math.ceil(inset.y), height - 3 - Math.ceil(inset.y)) * width
      + clamp(Math.round(x), 2 + Math.ceil(inset.x), width - 3 - Math.ceil(inset.x))) * 4);
  const paper = [0, 1, 2].map((channel) => corners.reduce((sum, corner) => sum + data[corner + channel], 0) / corners.length);
  fillSilhouette(0, 0, width, height, (red, green, blue, alpha) => Math.min(
    alpha,
    (Math.hypot(red - paper[0], green - paper[1], blue - paper[2]) - 40) * 8,
  ));
}

function refreshSource() {
  drawSource();
  updateHolePicture();
}

// The picker for the missing square is a small copy of the board itself.
function updateHolePicture() {
  const copy = document.createElement("canvas");
  const scale = Math.min(1, 320 / Math.max(sourceCanvas.width, sourceCanvas.height));
  copy.width = Math.max(1, Math.round(sourceCanvas.width * scale));
  copy.height = Math.max(1, Math.round(sourceCanvas.height * scale));
  const copyContext = copy.getContext("2d");
  copyContext.fillStyle = elements.backgroundColor.value;
  copyContext.fillRect(0, 0, copy.width, copy.height);
  copyContext.drawImage(sourceCanvas, 0, 0, copy.width, copy.height);
  elements.holePicker.style.setProperty("--picture", `url(${copy.toDataURL()})`);
  elements.holePicker.style.setProperty("--hole-color", elements.holeColor.value);
}

// Redraws the picture the tiles are cut from at the board's current pixel size.
function drawSource() {
  const board = boardRect();
  const width = Math.max(1, Math.round(board.width));
  const height = Math.max(1, Math.round(board.height));
  sourceCanvas.width = width;
  sourceCanvas.height = height;
  sourceContext.setTransform(1, 0, 0, 1, 0, 0);
  sourceContext.clearRect(0, 0, width, height);

  if (elements.sourceMode.value === "image") {
    if (!state.image) return;
    const scale = elements.imageFit.value === "contain"
      ? Math.min(width / state.image.naturalWidth, height / state.image.naturalHeight)
      : Math.max(width / state.image.naturalWidth, height / state.image.naturalHeight);
    const drawWidth = state.image.naturalWidth * scale;
    const drawHeight = state.image.naturalHeight * scale;
    sourceContext.drawImage(state.image, (width - drawWidth) / 2, (height - drawHeight) / 2, drawWidth, drawHeight);
    if (elements.imageSilhouette.checked) drawImageSilhouette(width, height);
    return;
  }

  if (elements.sourceMode.value === "silhouette") {
    const glyph = visibleGlyphs(elements.silhouetteInput.value)[0];
    const size = Math.min(width, height);
    if (glyph) drawGlyph(glyph, (width - size) / 2, (height - size) / 2, size, true);
    return;
  }

  if (elements.sourceMode.value === "tiles") {
    const glyphs = visibleGlyphs(elements.tilesInput.value);
    if (!glyphs.length) return;
    let next = 0;
    for (let cell = 0; cell < cellCount(); cell += 1) {
      if (cell === holeIndex()) continue;
      drawGlyph(glyphs[next % glyphs.length], (cell % columns()) * board.cell, Math.floor(cell / columns()) * board.cell, board.cell, elements.asSilhouette.checked);
      next += 1;
    }
    return;
  }

  const text = MotionToolkit.graphemes(elements.textInput.value)[0] || "";
  if (!text) return;
  sourceContext.fillStyle = elements.textColor.value;
  sourceContext.textAlign = "center";
  sourceContext.textBaseline = "middle";
  // Grow the glyph until it fills the shorter side of the board.
  const target = Math.min(width, height) * 0.92;
  let size = target;
  sourceContext.font = `800 ${size}px ${fontFamily()}`;
  const measured = sourceContext.measureText(text);
  const glyphWidth = measured.width || size;
  if (glyphWidth > width * 0.96) {
    size = size * (width * 0.96) / glyphWidth;
    sourceContext.font = `800 ${size}px ${fontFamily()}`;
  }
  sourceContext.fillText(text, width / 2, height / 2);
}

function visibleGlyphs(text) {
  return MotionToolkit.graphemes(text).filter((glyph) => glyph.trim());
}

const roundedRectPath = MotionToolkit.roundedRectPath;

function render(playhead = 0) {
  const width = elements.canvas.width;
  const height = elements.canvas.height;
  context.setTransform(1, 0, 0, 1, 0, 0);
  MotionToolkit.paintBackground(context, elements.backgroundColor.value);

  const board = boardRect();
  const gap = Number(elements.tileGap.value);
  const radius = Number(elements.cornerRadius.value);
  const columnCount = columns();
  const seconds = playhead * finish.end();

  // The hole is painted first so tiles always slide over it.
  const hole = holeIndex();
  context.fillStyle = elements.holeColor.value;
  roundedRectPath(
    context,
    board.x + (hole % columnCount) * board.cell + gap / 2,
    board.y + Math.floor(hole / columnCount) * board.cell + gap / 2,
    board.cell - gap,
    board.cell - gap,
    radius,
  );
  context.fill();

  const positions = tilePositions(seconds);
  const ready = elements.sourceMode.value !== "image" || Boolean(state.image);
  [...positions.entries()].forEach(([tile, position]) => {
    const x = board.x + position.column * board.cell + gap / 2;
    const y = board.y + position.row * board.cell + gap / 2;
    const size = board.cell - gap;
    if (size <= 0) return;
    context.save();
    roundedRectPath(context, x, y, size, size, radius);
    context.clip();
    // Tiles are opaque, or the hole would show through one parked on it.
    context.fillStyle = elements.backgroundColor.value;
    context.fillRect(x, y, size, size);
    if (ready) {
      // A tile shows the slice of the picture that belongs at its home cell.
      const sourceX = (tile % columnCount) * board.cell + gap / 2;
      const sourceY = Math.floor(tile / columnCount) * board.cell + gap / 2;
      context.drawImage(sourceCanvas, sourceX, sourceY, size, size, x, y, size, size);
    }
    context.restore();
    context.strokeStyle = "rgba(23, 36, 43, 0.16)";
    context.lineWidth = 1.5;
    roundedRectPath(context, x + 0.75, y + 0.75, size - 1.5, size - 1.5, Math.max(0, radius - 0.75));
    context.stroke();
    if (elements.showNumbers.checked) {
      context.fillStyle = "rgba(23, 36, 43, 0.55)";
      context.font = `700 ${Math.max(10, size * 0.17)}px ${fontFamily()}`;
      context.textAlign = "left";
      context.textBaseline = "top";
      context.fillText(String(tile + 1), x + size * 0.08, y + size * 0.06);
    }
  });

  updateStatus(seconds);
}

function updateStatus(seconds) {
  const done = completedMoves(seconds);
  elements.stageStatus.textContent = done >= state.moves.length && state.moves.length
    ? `完成`
    : `${done} / ${state.moves.length} 手`;
}

function holeName(index) {
  const columnCount = columns();
  return `${index % columnCount + 1}列 ${Math.floor(index / columnCount) + 1}行`;
}

function renderHolePicker() {
  const total = cellCount();
  elements.holePicker.replaceChildren();
  elements.holePicker.style.gridTemplateColumns = `repeat(${columns()}, minmax(0, 1fr))`;
  elements.holePicker.style.setProperty("--picture-size", `${columns() * 100}% ${rows() * 100}%`);
  for (let index = 0; index < total; index += 1) {
    const button = document.createElement("button");
    button.type = "button";
    button.classList.toggle("is-assigned", index === holeIndex());
    button.setAttribute("aria-label", `${holeName(index)} を欠けたマスにする`);
    button.setAttribute("aria-pressed", String(index === holeIndex()));
    const column = index % columns();
    const row = Math.floor(index / columns());
    button.style.setProperty("--cell-position", `${column / (columns() - 1) * 100}% ${row / (rows() - 1) * 100}%`);
    button.addEventListener("click", () => {
      state.holeIndex = index;
      rebuildAndReset();
      elements.holePicker.children[index]?.focus({ preventScroll: true });
    });
    elements.holePicker.append(button);
  }
}

function updateLabels() {
  elements.gridColumnsValue.value = `${columns()} マス`;
  elements.gridRowsValue.value = `${rows()} マス`;
  elements.tileGapValue.value = `${elements.tileGap.value} px`;
  elements.cornerRadiusValue.value = `${elements.cornerRadius.value} px`;
  elements.moveCountValue.value = `${state.moves.length} 手`;
  elements.moveDurationValue.value = `${moveTime().toFixed(2)} 秒`;
  elements.moveIntervalValue.value = `${moveInterval().toFixed(2)} 秒`;
  elements.inkColorRow.hidden = elements.sourceMode.value === "image" && !elements.imageSilhouette.checked;
  [elements.textColor, elements.backgroundColor, elements.holeColor]
    .forEach((control) => { control.nextElementSibling.value = control.value.toUpperCase(); });
}

function setMessage(message) {
  elements.canvasMessage.hidden = !message;
  if (message) elements.canvasMessage.textContent = message;
}

const player = MotionToolkit.createPlayer({
  canvas: elements.canvas,
  getDuration: () => finish.end(),
  finish,
  isReady: () => state.moves.length > 0 && (elements.sourceMode.value !== "image" || Boolean(state.image)),
  render,
  onControlChange: saveSettings,
  getFileBase: () => ({
    image: `${state.imageName.replace(/\.[^.]+$/, "") || "image"}-puzzle`,
    silhouette: "silhouette-puzzle",
    tiles: "tiles-puzzle",
  }[elements.sourceMode.value] || `${elements.textInput.value.trim() || "puzzle"}-slide`),
});

function rebuildAndReset() {
  buildPuzzle();
  refreshSource();
  renderHolePicker();
  player.reset();
  player.update();
  updateLabels();
  saveSettings();
  render(0);
}

function resetAndRender() {
  player.reset();
  player.update();
  updateLabels();
  saveSettings();
  render(0);
}

// --- local fonts -----------------------------------------------------------

async function applyLocalFont(buffer, name) {
  const family = await MotionFonts.registerFontFile(buffer, "SlidePuzzleLocal");
  state.localFontFamily = family;
  state.localFontName = name;
  elements.fontFileName.textContent = name;
  elements.fontClear.hidden = false;
  saveSettings();
  refreshSource();
  render(player.state.playhead);
}

async function loadLocalFont(file) {
  if (!file) return;
  if (file.size > MotionFonts.MAX_FONT_BYTES) {
    player.showToast("30MB以下のフォントを選択してください");
    return;
  }
  try {
    const buffer = await file.arrayBuffer();
    await applyLocalFont(buffer, file.name);
    await fontStore.write({ buffer, name: file.name });
    player.showToast(`${file.name}を適用しました`);
  } catch {
    player.showToast("フォントを読み込めませんでした");
  }
}

async function clearLocalFont(notify = true) {
  state.localFontFamily = "";
  state.localFontName = "";
  elements.fontFileName.textContent = "端末内のフォント";
  elements.fontClear.hidden = true;
  elements.fontFile.value = "";
  await fontStore.remove();
  saveSettings();
  refreshSource();
  render(player.state.playhead);
  if (notify) player.showToast("端末内のフォントを解除しました");
}

async function restoreLocalFont(settings) {
  if (!settings?.localFontName) return;
  try {
    const asset = await fontStore.read();
    if (!asset?.buffer) throw new Error("Stored font was not found");
    await applyLocalFont(asset.buffer, asset.name || settings.localFontName);
  } catch {
    await clearLocalFont(false);
  }
}

// --- image input -----------------------------------------------------------

async function loadImage(file) {
  try {
    const loaded = await MotionToolkit.loadImageFile(file);
    state.image = loaded.image;
    state.imageName = loaded.name;
    state.imageBytes = loaded.bytes;
    elements.fileName.textContent = loaded.name;
    elements.fileMeta.textContent = `${(loaded.bytes / 1024).toFixed(loaded.bytes > 1024 * 1024 ? 0 : 1)} KB`;
    setMessage();
    refreshSource();
    resetAndRender();
  } catch (error) {
    player.showToast(error?.message || "画像を読み込めませんでした");
  }
}

function updateSourceMode() {
  const mode = elements.sourceMode.value;
  const isImage = mode === "image";
  elements.textSource.hidden = mode !== "text";
  elements.silhouetteSource.hidden = mode !== "silhouette";
  elements.tilesSource.hidden = mode !== "tiles";
  elements.silhouettePicker.hidden = mode !== "silhouette" && mode !== "tiles";
  elements.silhouetteToggle.hidden = mode !== "tiles";
  elements.fontSource.hidden = mode !== "text" && mode !== "tiles";
  elements.imageSource.hidden = !isImage;
  setMessage(isImage && !state.image ? "画像を選択してください" : "");
}

function buildSilhouettePicker() {
  elements.silhouettePicker.replaceChildren(...SILHOUETTES.map((glyph) => {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = glyph;
    button.addEventListener("click", () => {
      const input = elements.sourceMode.value === "tiles" ? elements.tilesInput : elements.silhouetteInput;
      input.value = elements.sourceMode.value === "tiles" ? input.value + glyph : glyph;
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    return button;
  }));
}

// --- wiring ----------------------------------------------------------------

elements.sourceMode.addEventListener("change", () => {
  updateSourceMode();
  refreshSource();
  resetAndRender();
});
[elements.textInput, elements.silhouetteInput, elements.tilesInput, elements.asSilhouette, elements.imageSilhouette]
  .forEach((control) => control.addEventListener("input", () => {
    refreshSource();
    resetAndRender();
  }));
elements.imageFit.addEventListener("change", () => {
  refreshSource();
  resetAndRender();
});
[elements.gridColumns, elements.gridRows].forEach((control) => control.addEventListener("input", () => {
  // A different board size invalidates the hole and the scramble alike.
  state.holeIndex = -1;
  rebuildAndReset();
}));
[elements.tileGap, elements.cornerRadius].forEach((control) => control.addEventListener("input", () => {
  refreshSource();
  resetAndRender();
}));
elements.showNumbers.addEventListener("change", resetAndRender);
[elements.backgroundColor, elements.holeColor, elements.textColor].forEach((control) => control.addEventListener("input", () => {
  refreshSource();
  resetAndRender();
}));
elements.moveCount.addEventListener("input", rebuildAndReset);
[elements.moveDuration, elements.moveInterval].forEach((control) => control.addEventListener("input", resetAndRender));
elements.easing.addEventListener("change", resetAndRender);
elements.shuffle.addEventListener("click", () => {
  state.seed = Date.now();
  rebuildAndReset();
  player.showToast("バラし方をシャッフルしました");
});
elements.fontStyle.addEventListener("change", async () => {
  if (elements.fontStyle.value !== state.lastFontStyle) await clearLocalFont(false);
  state.lastFontStyle = elements.fontStyle.value;
  refreshSource();
  resetAndRender();
});
elements.fontFile.addEventListener("change", () => loadLocalFont(elements.fontFile.files?.[0]));
elements.fontClear.addEventListener("click", () => clearLocalFont());
elements.fileSummary.addEventListener("click", () => elements.fileInput.click());
elements.fileInput.addEventListener("change", () => {
  const file = elements.fileInput.files?.[0];
  if (file) loadImage(file);
});
["dragover", "dragleave", "drop"].forEach((type) => elements.fileSummary.addEventListener(type, (event) => {
  event.preventDefault();
  elements.fileSummary.classList.toggle("is-dragging", type === "dragover");
  if (type === "drop") {
    const file = event.dataTransfer?.files?.[0];
    if (file) loadImage(file);
  }
}));
elements.outputSize.addEventListener("change", () => {
  MotionToolkit.resizeOutputCanvas(elements.canvas, elements.outputSize.value, elements.stageDimensions, OUTPUT_WIDTH, OUTPUT_HEIGHT);
  refreshSource();
  resetAndRender();
});

const restoredSettings = restoreSettings();
MotionToolkit.resizeOutputCanvas(elements.canvas, elements.outputSize.value, elements.stageDimensions, OUTPUT_WIDTH, OUTPUT_HEIGHT);
buildSilhouettePicker();
updateSourceMode();
buildPuzzle();
refreshSource();
renderHolePicker();
updateLabels();
player.update();
render(0);
restoreLocalFont(restoredSettings);

MotionHistory.register({
  save: saveSettings,
  restore() {
    restoreSettings();
    MotionToolkit.resizeOutputCanvas(elements.canvas, elements.outputSize.value, elements.stageDimensions, OUTPUT_WIDTH, OUTPUT_HEIGHT);
    updateSourceMode();
    buildPuzzle();
    refreshSource();
    renderHolePicker();
    updateLabels();
    player.update();
    player.render();
  },
});
