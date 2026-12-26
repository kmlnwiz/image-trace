"use strict";

const OUTPUT_WIDTH = 800;
const OUTPUT_HEIGHT = 800;
const SOURCE_WIDTH = 1024;
const SOURCE_BASELINE = 900;
const CHARACTER_PADDING = 32;
const RANDOM_KANJI_SETTINGS_KEY = "motion-lab:random-kanji-settings:v1";
const DATA_CACHE_PREFIX = "motion-lab:hanzi-writer-jp:";
const DATA_CACHE_INDEX_KEY = "motion-lab:hanzi-writer-jp-cache-index:v1";
const MAX_DATA_CACHE_ENTRIES = 24;

const elements = {
  canvas: document.querySelector("#kanjiCanvas"),
  characterInput: document.querySelector("#characterInput"),
  dataStatus: document.querySelector("#dataStatus"),
  strokeCount: document.querySelector("#strokeCount"),
  cycles: document.querySelector("#cycles"),
  finishDurationControl: document.querySelector("#finishDurationControl"),
  cyclesValue: document.querySelector("#cyclesValue"),
  strokesPerStep: document.querySelector("#strokesPerStep"),
  strokesPerStepValue: document.querySelector("#strokesPerStepValue"),
  stepInterval: document.querySelector("#stepInterval"),
  stepIntervalValue: document.querySelector("#stepIntervalValue"),
  displayMode: document.querySelector("#displayMode"),
  revealStyle: document.querySelector("#revealStyle"),
  shuffleButton: document.querySelector("#shuffleButton"),
  autoShuffle: document.querySelector("#autoShuffle"),
  sequencePreview: document.querySelector("#sequencePreview"),
  guideOpacity: document.querySelector("#guideOpacity"),
  guideOpacityValue: document.querySelector("#guideOpacityValue"),
  guideColor: document.querySelector("#guideColor"),
  inkColor: document.querySelector("#inkColor"),
  backgroundColor: document.querySelector("#backgroundColor"),
  colorControls: [...document.querySelectorAll('.color-control input[type="color"]')],
  stageStatus: document.querySelector("#stageStatus"),
  canvasMessage: document.querySelector("#canvasMessage"),
  previewSpeed: document.querySelector("#previewSpeed"),
  outputSize: document.querySelector("#outputSize"),
  stageDimensions: document.querySelector("#stageDimensions"),
};

const context = elements.canvas.getContext("2d");
const segmenter = typeof Intl.Segmenter === "function"
  ? new Intl.Segmenter("ja", { granularity: "grapheme" })
  : null;

function newSeed() {
  return Math.floor(Math.random() * 2147483647);
}

const state = {
  character: "舞",
  strokes: [],
  groups: [],
  seed: newSeed(),
  legacyDuration: null,
  isLoading: false,
  loadTimer: 0,
  loadRequestId: 0,
  loadController: null,
};

let player = null;

// One round shows every stroke of the character once.
function cycleSeconds() {
  return Math.ceil(state.strokes.length / Number(elements.strokesPerStep.value)) * Number(elements.stepInterval.value);
}

function middleSeconds() {
  return Number(elements.cycles.value) * cycleSeconds();
}

const finish = MotionFinish.createFinish({
  getPlan() {
    const finishStart = middleSeconds();
    return { end: finishStart + (finish.mode() === "none" ? 0 : finish.duration()), finishStart, continues: true, loops: true, empty: !state.strokes.length };
  },
  onChange() {
    saveSettings();
    player.update();
  },
  seek: (seconds, thenPlay) => player.seek(seconds, thenPlay),
});

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function splitCharacters(value) {
  const normalized = value.normalize("NFC");
  return segmenter
    ? [...segmenter.segment(normalized)].map((part) => part.segment)
    : Array.from(normalized);
}

function saveSettings() {
  MotionStorage.write(RANDOM_KANJI_SETTINGS_KEY, {
    character: state.character,
    cycles: elements.cycles.value,
    seed: state.seed,
    strokesPerStep: elements.strokesPerStep.value,
    stepInterval: elements.stepInterval.value,
    displayMode: elements.displayMode.value,
    revealStyle: elements.revealStyle.value,
    autoShuffle: elements.autoShuffle.checked,
    guideOpacity: elements.guideOpacity.value,
    guideColor: elements.guideColor.value,
    inkColor: elements.inkColor.value,
    backgroundColor: elements.backgroundColor.value,
    previewSpeed: elements.previewSpeed.value,
    outputSize: elements.outputSize.value,
    finish: finish.values(),
  });
}

function restoreSettings() {
  const settings = MotionStorage.read(RANDOM_KANJI_SETTINGS_KEY);
  if (!settings || typeof settings !== "object") return null;
  if (typeof settings.character === "string" && splitCharacters(settings.character).length) {
    state.character = splitCharacters(settings.character)[0];
    elements.characterInput.value = state.character;
  }
  const controls = {
    cycles: elements.cycles,
    strokesPerStep: elements.strokesPerStep,
    stepInterval: elements.stepInterval,
    displayMode: elements.displayMode,
    revealStyle: elements.revealStyle,
    guideOpacity: elements.guideOpacity,
    guideColor: elements.guideColor,
    inkColor: elements.inkColor,
    backgroundColor: elements.backgroundColor,
    previewSpeed: elements.previewSpeed,
    outputSize: elements.outputSize,
  };
  // The limit still belongs to the character before; the new one sets its own.
  elements.strokesPerStep.max = "64";
  Object.entries(controls).forEach(([name, control]) => {
    MotionStorage.restoreControl(control, settings[name]);
  });
  finish.restore(settings, settings.duration);
  if (Number.isFinite(settings.seed)) state.seed = settings.seed;
  // It used to be a time, which could cut the last round short. How many rounds
  // that makes is known once the strokes are here.
  if (settings.cycles === undefined) state.legacyDuration = Number(settings.duration) || null;
  if (typeof settings.autoShuffle === "boolean") {
    elements.autoShuffle.checked = settings.autoShuffle;
  }
  elements.colorControls.forEach((input) => {
    input.nextElementSibling.value = input.value.toUpperCase();
  });
  return settings;
}

function readDataCache(character) {
  try {
    const value = localStorage.getItem(`${DATA_CACHE_PREFIX}${character}`);
    return value ? JSON.parse(value) : null;
  } catch {
    return null;
  }
}

function writeDataCache(character, data) {
  try {
    localStorage.setItem(`${DATA_CACHE_PREFIX}${character}`, JSON.stringify(data));
    const savedIndex = JSON.parse(localStorage.getItem(DATA_CACHE_INDEX_KEY) || "[]");
    const index = [character, ...savedIndex.filter((item) => item !== character)];
    while (index.length > MAX_DATA_CACHE_ENTRIES) {
      const expired = index.pop();
      localStorage.removeItem(`${DATA_CACHE_PREFIX}${expired}`);
    }
    localStorage.setItem(DATA_CACHE_INDEX_KEY, JSON.stringify(index));
  } catch {
    // The current character remains usable if browser storage is unavailable.
  }
}

async function fetchCharacterData(character, signal) {
  const cached = readDataCache(character);
  if (cached) return cached;

  const encodedCharacter = encodeURIComponent(character);
  const urls = [
    `https://cdn.jsdelivr.net/npm/hanzi-writer-data-jp@0/${encodedCharacter}.json`,
    `https://cdn.jsdelivr.net/gh/chanind/hanzi-writer-data-jp@master/data/${encodedCharacter}.json`,
    `https://raw.githubusercontent.com/chanind/hanzi-writer-data-jp/master/data/${encodedCharacter}.json`,
  ];
  let lastError = null;
  for (const url of urls) {
    try {
      const response = await fetch(url, { signal, mode: "cors" });
      if (!response.ok) {
        lastError = new Error(`HTTP ${response.status}`);
        continue;
      }
      const data = await response.json();
      if (!Array.isArray(data.strokes) || !data.strokes.length) {
        throw new Error("Invalid character data");
      }
      writeDataCache(character, data);
      return data;
    } catch (error) {
      if (error.name === "AbortError") throw error;
      lastError = error;
    }
  }
  throw lastError || new Error("Character data could not be loaded");
}

function parseCharacterData(data) {
  if (!Array.isArray(data.strokes) || !data.strokes.length) {
    throw new Error("Stroke outlines are missing");
  }
  return data.strokes.map((pathData, index) => ({
    number: index + 1,
    path: pathData,
    shape: new Path2D(pathData),
  }));
}

function setDataStatus(message, type = "loading") {
  elements.dataStatus.lastElementChild.textContent = message;
  elements.dataStatus.classList.toggle("is-ready", type === "ready");
  elements.dataStatus.classList.toggle("is-error", type === "error");
}

function setCanvasMessage(message = "") {
  elements.canvasMessage.textContent = message;
  elements.canvasMessage.hidden = !message;
}

function createRandomOrder(random) {
  const order = state.strokes.map((_, index) => index);
  for (let index = order.length - 1; index > 0; index -= 1) {
    const swapIndex = Math.floor(random() * (index + 1));
    [order[index], order[swapIndex]] = [order[swapIndex], order[index]];
  }
  return order;
}

function buildGroups() {
  if (!state.strokes.length) {
    state.groups = [];
    renderSequencePreview();
    return;
  }
  const amount = Math.max(1, Number(elements.strokesPerStep.value) || 1);
  const random = MotionToolkit.seededRandom(state.seed);
  state.groups = [];
  for (let cycle = 0; cycle < Number(elements.cycles.value); cycle += 1) {
    const order = createRandomOrder(random);
    for (let index = 0; index < order.length; index += amount) {
      state.groups.push({ strokes: order.slice(index, index + amount), cycle, position: Math.floor(index / amount) });
    }
  }
  renderSequencePreview();
}

function randomizeOrder(announce = false) {
  if (!state.strokes.length) return;
  state.seed = newSeed();
  buildGroups();
  saveSettings();
  player.setProgress(0, false);
  syncTimingLimits();
  player.update();
  player.render();
  if (announce) player.showToast("表示順をシャッフルしました");
}

function renderSequencePreview() {
  elements.sequencePreview.replaceChildren();
  const visibleGroups = state.groups.slice(0, 24);
  visibleGroups.forEach((group, index) => {
    const item = document.createElement("button");
    item.type = "button";
    item.dataset.groupIndex = String(index);
    const numbers = group.strokes.map((strokeIndex) => state.strokes[strokeIndex].number).join("・");
    item.title = `${group.cycle + 1}巡目 · 第${numbers.replaceAll("・", "・第")}画`;
    item.setAttribute("aria-label", `${item.title}へ移動`);
    item.append(KanjiStrokes.strokeDrawing(state.strokes, group.strokes));
    if (group.position === 0) {
      const badge = document.createElement("small");
      badge.textContent = `${group.cycle + 1}巡`;
      item.append(badge);
    }
    item.addEventListener("click", () => showGroup(index));
    elements.sequencePreview.append(item);
  });
  if (state.groups.length > visibleGroups.length) {
    const more = document.createElement("span");
    more.className = "sequence-more";
    more.textContent = `+${state.groups.length - visibleGroups.length}`;
    elements.sequencePreview.append(more);
  }
}

// Seeks to the first moment of a group. The finish can change the pace, so the
// position is searched for instead of computed.
function showGroup(index) {
  if (player.state.isExporting) return;
  let [low, high] = [0, 1000];
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (activeGroupIndex(finish.contentAt(middle / 1000 * finish.total())) >= index) high = middle;
    else low = middle + 1;
  }
  player.setProgress(low / 1000);
}

function syncTimingLimits() {
  const strokeCount = state.strokes.length;
  if (!strokeCount) {
    elements.cycles.disabled = true;
    elements.strokesPerStep.disabled = true;
    elements.stepInterval.disabled = true;
    return;
  }

  elements.strokesPerStep.max = String(Math.max(1, strokeCount));
  elements.strokesPerStep.value = String(clamp(Number(elements.strokesPerStep.value), 1, Math.max(1, strokeCount)));

  elements.cycles.disabled = false;
  elements.strokesPerStep.disabled = false;
  elements.stepInterval.disabled = false;
}

async function loadStrokeData(character) {
  const requestId = ++state.loadRequestId;
  state.loadController?.abort();
  state.loadController = new AbortController();
  state.isLoading = true;
  state.strokes = [];
  state.groups = [];
  player.setProgress(0, false);
  syncTimingLimits();
  renderSequencePreview();
  setDataStatus("日本語用の画データを読み込み中");
  setCanvasMessage("漢字の画データを読み込んでいます…");
  player.update();
  player.render();

  try {
    const data = await fetchCharacterData(character, state.loadController.signal);
    const strokes = parseCharacterData(data);
    if (requestId !== state.loadRequestId) return;
    state.strokes = strokes;
    state.isLoading = false;
    syncTimingLimits();
    if (state.legacyDuration) elements.cycles.value = String(clamp(Math.round(state.legacyDuration / cycleSeconds()), 1, 10));
    state.legacyDuration = null;
    buildGroups();
    setDataStatus(`${strokes.length}画をランダムに分割`, "ready");
    setCanvasMessage();
    saveSettings();
    player.update();
    player.render();
  } catch (error) {
    if (error.name === "AbortError" || requestId !== state.loadRequestId) return;
    state.isLoading = false;
    setDataStatus("日本語用の画データが見つかりません", "error");
    setCanvasMessage("この文字の画データを取得できませんでした。漢字1文字とネット接続を確認してください。");
    player.update();
    player.render();
  }
}

function applyCharacterTransform(ctx) {
  const width = elements.canvas.width;
  const height = elements.canvas.height;
  const scaledPadding = CHARACTER_PADDING * Math.min(width, height) / OUTPUT_WIDTH;
  const availableWidth = width - scaledPadding * 2;
  const availableHeight = height - scaledPadding * 2;
  const scale = Math.min(availableWidth / SOURCE_WIDTH, availableHeight / SOURCE_WIDTH);
  const x = width / 2 - SOURCE_WIDTH * scale / 2;
  const y = height / 2 + SOURCE_BASELINE * scale / 2;
  ctx.setTransform(scale, 0, 0, -scale, x, y);
}

function resizeOutputCanvas() {
  MotionToolkit.resizeOutputCanvas(elements.canvas, elements.outputSize.value, elements.stageDimensions, OUTPUT_WIDTH, OUTPUT_HEIGHT);
}

function drawStroke(stroke, alpha = 1, color = elements.inkColor.value) {
  context.save();
  applyCharacterTransform(context);
  context.globalAlpha = clamp(alpha, 0, 1);
  context.fillStyle = color;
  context.fill(stroke.shape);
  context.restore();
}

function groupAmounts(cursor) {
  const interval = Number(elements.stepInterval.value);
  const isInstant = elements.revealStyle.value === "instant";
  const fadeDuration = Math.min(0.35, Math.max(0.08, interval * 0.3));
  return state.groups.map((_, index) => {
    const elapsed = cursor - index * interval;
    return isInstant ? Number(elapsed >= 0) : clamp(elapsed / fadeDuration, 0, 1);
  });
}

function activeGroupIndex(cursor) {
  if (!state.groups.length) return -1;
  return clamp(Math.floor(cursor / Number(elements.stepInterval.value)), 0, state.groups.length - 1);
}

// How visible each stroke is: first what the shuffled groups show, then the
// finish filling in whatever is still missing.
function strokeAmounts(seconds) {
  const shown = state.strokes.map(() => 0);
  const groups = groupAmounts(seconds);
  const active = activeGroupIndex(seconds);
  const cumulative = elements.displayMode.value !== "replace";
  state.groups.forEach((group, index) => {
    const visible = cumulative ? group.cycle === state.groups[active].cycle && index <= active : index === active;
    if (visible) group.strokes.forEach((stroke) => { shown[stroke] = groups[index]; });
  });
  const local = (seconds - middleSeconds()) / finish.duration();
  if (local <= 0 || finish.mode() === "none") return shown;
  const missing = shown.flatMap((amount, index) => (amount > 0 ? [] : [index]));
  missing.forEach((stroke, order) => {
    shown[stroke] = clamp(finish.mode() === "order" ? local * missing.length - order : local, 0, 1);
  });
  return shown;
}

function render(playhead) {
  context.save();
  context.setTransform(1, 0, 0, 1, 0, 0);
  context.globalAlpha = 1;
  MotionToolkit.paintBackground(context, elements.backgroundColor.value);

  if (state.strokes.length) {
    const guideOpacity = Number(elements.guideOpacity.value) / 100;
    if (guideOpacity > 0) {
      state.strokes.forEach((stroke) => drawStroke(stroke, guideOpacity, elements.guideColor.value));
    }

    strokeAmounts(playhead * finish.end()).forEach((amount, index) => { if (amount > 0) drawStroke(state.strokes[index], amount); });
  }
  context.restore();
}

function updateSequenceProgress(active, finished) {
  [...elements.sequencePreview.children].forEach((item) => {
    const groupIndex = Number(item.dataset.groupIndex);
    item.classList.toggle("is-current", !finished && groupIndex === active);
    item.classList.toggle("is-done", Number.isFinite(groupIndex) && (finished || groupIndex < active));
  });
}

function updateLabels(playhead, clip) {
  finish.update();
  const seconds = playhead * finish.end();
  const hasData = state.strokes.length > 0;
  elements.strokeCount.value = hasData ? `${state.strokes.length} 画` : "— 画";
  elements.cyclesValue.value = `${elements.cycles.value} 回`;
  elements.finishDurationControl.hidden = finish.mode() === "none";
  elements.strokesPerStepValue.value = `${elements.strokesPerStep.value} 画`;
  elements.stepIntervalValue.value = `${Number(elements.stepInterval.value).toFixed(1)} 秒`;
  elements.guideOpacityValue.value = `${elements.guideOpacity.value}%`;
  elements.shuffleButton.disabled = !hasData || state.isLoading || clip.isExporting;

  if (state.isLoading) {
    elements.stageStatus.textContent = "画データを読み込み中";
  } else if (!hasData) {
    elements.stageStatus.textContent = "画データなし";
  } else {
    const active = activeGroupIndex(seconds);
    const group = state.groups[active];
    const finishing = seconds > middleSeconds();
    elements.stageStatus.textContent = finishing ? "仕上げ" : `${group.cycle + 1}巡目`;
  }
  updateSequenceProgress(activeGroupIndex(seconds), clip.position >= 1 && !finish.isLoop());
}

function shuffleAgain() {
  if (!elements.autoShuffle.checked) return;
  state.seed = newSeed();
  buildGroups();
}

player = MotionToolkit.createPlayer({
  canvas: elements.canvas,
  getDuration: () => finish.end(),
  finish,
  isReady: () => state.strokes.length > 0 && !state.isLoading,
  render,
  onUpdate: updateLabels,
  onControlChange: saveSettings,
  onReplay: shuffleAgain,
  onLoop: shuffleAgain,
  getFileBase: () => `${state.character || "kanji"}-random-kanji`,
});

elements.characterInput.addEventListener("input", () => {
  const [character = ""] = splitCharacters(elements.characterInput.value);
  elements.characterInput.value = character;
  state.character = character;
  clearTimeout(state.loadTimer);
  state.loadController?.abort();
  state.strokes = [];
  state.groups = [];
  player.reset();
  syncTimingLimits();
  renderSequencePreview();
  saveSettings();
  if (!character) {
    state.isLoading = false;
    setDataStatus("漢字を1文字入力してください", "error");
    setCanvasMessage("左の欄に漢字を1文字入力してください。");
    player.update();
    return;
  }
  state.loadTimer = window.setTimeout(() => loadStrokeData(character), 220);
});

function rebuildAnimation() {
  player.setProgress(0, false);
  syncTimingLimits();
  buildGroups();
  saveSettings();
  player.update();
  player.render();
}

elements.cycles.addEventListener("input", rebuildAnimation);
elements.strokesPerStep.addEventListener("input", rebuildAnimation);
elements.stepInterval.addEventListener("input", rebuildAnimation);
[elements.displayMode, elements.revealStyle].forEach((control) => {
  control.addEventListener("change", () => {
    saveSettings();
    player.update();
    player.render();
  });
});
elements.shuffleButton.addEventListener("click", () => randomizeOrder(true));
elements.autoShuffle.addEventListener("change", saveSettings);
elements.guideOpacity.addEventListener("input", () => {
  saveSettings();
  player.update();
  player.render();
});
elements.colorControls.forEach((input) => {
  input.addEventListener("input", () => {
    input.nextElementSibling.value = input.value.toUpperCase();
    saveSettings();
    player.render();
  });
});
elements.outputSize.addEventListener("change", () => {
  resizeOutputCanvas();
  saveSettings();
  player.render();
});

(async function init() {
  restoreSettings();
  resizeOutputCanvas();
  syncTimingLimits();
  player.update();
  player.render();
  await loadStrokeData(state.character);
})();

MotionHistory.register({
  save: saveSettings,
  isBusy: () => state.isLoading,
  restore() {
    const { character } = state;
    restoreSettings();
    resizeOutputCanvas();
    if (state.character !== character || !state.strokes.length) {
      loadStrokeData(state.character);
      return;
    }
    syncTimingLimits();
    buildGroups();
    player.update();
    player.render();
  },
});
