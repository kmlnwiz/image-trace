"use strict";

const SOLID_KANJI_SETTINGS_KEY = "motion-lab:solid-kanji-settings:v1";
const FONT_ASSET_KEY = "solid-kanji-local-font";
const MAX_CHARACTERS = 2;
// The hold may not swallow the whole clip; the camera still needs time to move.
const MAX_HOLD_RATIO = 0.8;

const element = (id) => document.querySelector(`#${id}`);
const elements = Object.fromEntries([
  "textInput", "characterCount", "layout", "letterGap", "letterGapValue", "fontStyle", "fontFile", "fontFileName", "fontClearButton",
  "bold", "boldValue", "pose", "depth", "depthValue", "size", "sizeValue", "perspective", "perspectiveValue", "shade", "shadeValue",
  "shadow", "shadowValue", "shadowBlur", "shadowBlurValue", "lightAngle", "lightAngleValue", "glow", "glowValue",
  "faceColor", "sideColor", "backgroundColor", "cameraMode", "startElevation", "startElevationValue", "startElevationControl",
  "middleElevation", "middleElevationValue", "middleElevationLabel",
  "endElevation", "endElevationValue", "endElevationControl", "finalMove", "finalMoveValue", "finalMoveControl", "turns", "turnsValue", "direction", "heading", "headingValue",
  "duration", "durationValue", "hold", "holdValue", "holdControl", "pauseSpin", "previewSpeed", "imageTime", "outputSize",
  "stageStatus", "stageDimensions", "canvasMessage",
].map((id) => [id, element(id)]));
const canvas = element("previewCanvas");
const context = canvas.getContext("2d");
const renderer = SolidGlyph.createRenderer();
const fontStore = MotionFonts.createFontStore(FONT_ASSET_KEY);
const state = { mesh: null, localFontFamily: "", localFontName: "", lastFontStyle: "sans" };

const SETTING_CONTROLS = ["layout", "letterGap", "fontStyle", "bold", "pose", "depth", "size", "perspective", "shade", "shadow", "shadowBlur", "lightAngle", "glow", "faceColor", "sideColor",
  "backgroundColor", "cameraMode", "startElevation", "middleElevation", "endElevation", "finalMove", "turns", "direction", "heading", "duration", "hold", "previewSpeed", "imageTime", "outputSize"];

const finish = MotionFinish.createFinish({
  getLoop(startShare) {
    const length = Number(elements.duration.value);
    const mode = elements.cameraMode.value;
    return { length, landing: mode === "loop" ? secondsToTop(startShare, length) : undefined };
  },
  // The one-way camera goes on from the middle's last angle to the final one.
  getPlan() {
    if (elements.cameraMode.value !== "once") return null;
    return { end: contentSeconds(), finishStart: Number(elements.duration.value) * Number(element("finishAt").value) / 100, fit: true };
  },
  onChange: () => refresh(),
  seek: (seconds, thenPlay) => player.seek(seconds, thenPlay),
});

// Seconds the one-way camera needs after the middle; none when it is already there.
function finalMoveSeconds() {
  if (elements.cameraMode.value !== "once" || elements.middleElevation.value === elements.endElevation.value) return 0;
  return Number(elements.finalMove.value);
}

function contentSeconds() {
  return Number(elements.duration.value) + finalMoveSeconds();
}

// The bouncing camera stops at the next top it comes to.
function secondsToTop(startShare, length) {
  const top = elements.pauseSpin.checked ? climbShare() : 0.5;
  const position = MotionPattern.loopPhase(startShare, length);
  if (elements.pauseSpin.checked && position >= top && position <= 1 - top) return 0.001;
  const start = startShare * length;
  const [here, next] = [0, 1].map((loops) => MotionPattern.secondsAtPhase(loops + top, length) - start);
  return here > 0.01 ? here : next;
}

function holdSeconds() {
  return Math.min(Number(elements.hold.value), Number(elements.duration.value) * MAX_HOLD_RATIO);
}

function holdShare() {
  return holdSeconds() / Number(elements.duration.value);
}

function climbShare() {
  return elements.cameraMode.value === "once" ? 1 : (1 - holdShare()) / 2;
}

function saveSettings() {
  const settings = { text: elements.textInput.value, pauseSpin: elements.pauseSpin.checked, localFontName: state.localFontName };
  SETTING_CONTROLS.forEach((name) => { settings[name] = elements[name].value; });
  settings.finish = finish.values();
  MotionStorage.write(SOLID_KANJI_SETTINGS_KEY, settings);
}

function restoreSettings() {
  const settings = MotionStorage.read(SOLID_KANJI_SETTINGS_KEY);
  if (!settings || typeof settings !== "object") return null;
  if (typeof settings.text === "string") elements.textInput.value = settings.text;
  if (typeof settings.pauseSpin === "boolean") elements.pauseSpin.checked = settings.pauseSpin;
  SETTING_CONTROLS.forEach((name) => MotionStorage.restoreControl(elements[name], settings[name]));
  // There used to be one end angle, reached within the middle.
  if (settings.middleElevation === undefined) MotionStorage.restoreControl(elements.middleElevation, settings.endElevation);
  if (!finish.restore(settings, elements.cameraMode.value === "once" ? settings.duration : null)) {
    document.querySelector("#finishEnding").value = "loop";
    // The rest at the top used to be part of the overall length.
    if (elements.cameraMode.value === "once") elements.duration.value = String(Math.max(1, Number(elements.duration.value) - holdSeconds()));
  }
  return settings;
}

function characters() {
  return MotionToolkit.graphemes(elements.textInput.value.replace(/\s/g, "")).slice(0, MAX_CHARACTERS);
}

function fontFamily() {
  if (state.localFontFamily) return `"${state.localFontFamily}", sans-serif`;
  if (elements.fontStyle.value === "serif") return '"Yu Mincho", "Hiragino Mincho ProN", "Noto Serif JP", serif';
  return '"Yu Gothic", "Hiragino Sans", "Noto Sans JP", sans-serif';
}

// Tracing the outline is the only slow step, so it runs when the shape changes
// and never per frame.
function rebuildMesh() {
  const text = characters();
  state.mesh = text.length ? SolidGlyph.buildMesh({
    characters: text,
    fontFamily: fontFamily(),
    vertical: elements.layout.value === "vertical",
    gap: Number(elements.letterGap.value) / 100,
    bold: Number(elements.bold.value) / 100,
  }) : null;
  renderer?.setMesh(state.mesh);
}

// Returns the camera height in degrees and the spin in turns. Spin is measured
// from the readable orientation and reaches 0 exactly at the highest point, so
// the word is upright when the camera looks straight at it.
function cameraAt(playhead) {
  const mode = elements.cameraMode.value;
  const start = Number(elements.startElevation.value);
  const end = Number(elements.middleElevation.value);
  const turns = Number(elements.turns.value);
  const duration = Number(elements.duration.value);
  const position = mode === "once" ? playhead : MotionPattern.loopPhase(playhead, duration);
  if (mode === "spin") {
    // Counting the spin back from where it stops leaves the word readable there.
    const rest = finish.isSlowing() ? MotionPattern.loopPhase(finish.landing() / duration, duration) : 0;
    return { elevation: end, spin: (position - rest) * turns };
  }

  const peak = mode === "once" ? 1 : 0.5;
  const climb = climbShare();
  const falling = position > peak;
  const lift = MotionToolkit.clamp((falling ? 1 - position : position) / climb, 0, 1);
  const between = (from, to, share) => MotionToolkit.lerp(from, to, (1 - Math.cos(MotionToolkit.clamp(share, 0, 1) * Math.PI)) / 2);
  let elevation = between(start, end, lift);
  if (mode === "once") {
    // Only the height changes course where the middle ends. The spin is one
    // motion across both parts, so it still comes to rest upright at the very end.
    const seconds = playhead * contentSeconds();
    elevation = seconds <= duration ? between(start, end, seconds / duration)
      : between(end, Number(elements.endElevation.value), (seconds - duration) / finalMoveSeconds());
  }
  if (mode === "loop" && !elements.pauseSpin.checked) return { elevation, spin: (position - peak) * turns };
  // Slows into the hold and speeds back up out of it, at matching speeds on
  // both sides of the loop point.
  const remaining = (1 - Math.sin(lift * Math.PI / 2)) * peak * turns;
  return { elevation, spin: falling ? remaining : -remaining };
}

// Column-major matrix from glyph space to the renderer's world (x right, y away,
// z up). A lying glyph spins about its thickness, a standing one about its own
// vertical axis.
function glyphPlacement(spin) {
  const turn = (spin * Number(elements.direction.value) + Number(elements.heading.value) / 360) * Math.PI * 2;
  const right = [Math.cos(turn), Math.sin(turn), 0];
  const far = [-Math.sin(turn), Math.cos(turn), 0];
  const up = [0, 0, 1];
  if (elements.pose.value === "standing") return [...right, ...up, ...far.map((value) => -value)];
  return [...right, ...far, ...up];
}

function render(playhead) {
  draw(playhead);
  finish.paint(context, playhead * contentSeconds());
}

function draw(playhead) {
  const { width, height } = canvas;
  context.fillStyle = elements.backgroundColor.value;
  context.fillRect(0, 0, width, height);
  const camera = cameraAt(playhead);
  const solid = renderer?.render({
    width,
    height,
    placement: glyphPlacement(camera.spin),
    elevation: camera.elevation,
    depth: Number(elements.depth.value) / 100,
    fieldOfView: Number(elements.perspective.value),
    scale: Number(elements.size.value) / 100,
    faceColor: MotionPattern.hexToRgb(elements.faceColor.value),
    sideColor: MotionPattern.hexToRgb(elements.sideColor.value),
    shade: Number(elements.shade.value) / 100,
    shadow: Number(elements.shadow.value) / 100,
    blur: Number(elements.shadowBlur.value) / 100,
    lightAngle: Number(elements.lightAngle.value),
  });
  if (solid) MotionPattern.drawWithGlow(context, solid, Number(elements.glow.value) / 100);
  elements.stageStatus.textContent = state.mesh ? `カメラの角度 ${Math.round(camera.elevation)}°` : "";
}

function updateLabels() {
  const spinOnly = elements.cameraMode.value === "spin";
  elements.characterCount.value = `${characters().length} / ${MAX_CHARACTERS}文字`;
  elements.letterGapValue.value = `${elements.letterGap.value}%`;
  elements.boldValue.value = `${elements.bold.value}%`;
  elements.depthValue.value = `${elements.depth.value}%`;
  elements.sizeValue.value = `${elements.size.value}%`;
  elements.perspectiveValue.value = `${elements.perspective.value}°`;
  elements.shadeValue.value = `${elements.shade.value}%`;
  elements.shadowValue.value = `${elements.shadow.value}%`;
  elements.shadowBlurValue.value = `${elements.shadowBlur.value}%`;
  elements.lightAngleValue.value = `${elements.lightAngle.value}°`;
  elements.glowValue.value = `${elements.glow.value}%`;
  elements.startElevationValue.value = `${elements.startElevation.value}°`;
  elements.middleElevationValue.value = `${elements.middleElevation.value}°`;
  elements.finalMoveValue.value = `${Number(elements.finalMove.value).toFixed(1)} 秒`;
  elements.endElevationValue.value = `${elements.endElevation.value}°`;
  elements.turnsValue.value = `${elements.turns.value} 周`;
  elements.headingValue.value = `${elements.heading.value}°`;
  elements.durationValue.value = `${Number(elements.duration.value).toFixed(1)} 秒`;
  elements.holdValue.value = `${Number(elements.hold.value).toFixed(1)} 秒`;
  elements.middleElevationLabel.textContent = spinOnly ? "カメラの角度" : "終わりの角度";
  elements.startElevationControl.hidden = spinOnly;
  elements.endElevationControl.hidden = elements.cameraMode.value !== "once";
  elements.finalMoveControl.hidden = finalMoveSeconds() === 0;
  elements.holdControl.hidden = elements.cameraMode.value !== "loop";
  const message = !renderer ? "このブラウザではWebGLを使えないため、立体を表示できません"
    : !characters().length ? "漢字を入力してください"
      : !state.mesh ? "この文字は立体にできませんでした" : "";
  elements.canvasMessage.textContent = message;
  elements.canvasMessage.hidden = !message;
}

const player = MotionToolkit.createPlayer({
  canvas,
  getDuration: contentSeconds,
  isReady: () => Boolean(renderer && state.mesh),
  render,
  // Read on every tick: the one-way camera should stop at the top, not restart.
  get loop() { return elements.cameraMode.value !== "once" && finish.isLoop(); },
  finish,
  onControlChange: saveSettings,
  getFileBase: () => `${characters().join("") || "kanji"}-solid`,
});

function refresh() {
  updateLabels();
  saveSettings();
  player.update();
  player.render();
}

function refreshShape() {
  rebuildMesh();
  if (!state.mesh) player.stop(false);
  refresh();
}

async function applyLocalFont(buffer, name) {
  state.localFontFamily = await MotionFonts.registerFontFile(buffer, "SolidKanjiLocal");
  state.localFontName = name;
  elements.fontFileName.textContent = name;
  elements.fontClearButton.hidden = false;
  refreshShape();
}

async function loadLocalFont(file) {
  if (!file) return;
  if (file.size > MotionFonts.MAX_FONT_BYTES) {
    player.showToast("30MB以下のフォントを選択してください");
    return;
  }
  let buffer;
  try {
    buffer = await file.arrayBuffer();
    await applyLocalFont(buffer, file.name);
  } catch {
    player.showToast("フォントを読み込めませんでした");
    return;
  }
  try {
    await fontStore.write({ buffer, name: file.name });
  } catch {
    // The font still works for this visit when storage is unavailable.
  }
  player.showToast(`${file.name}を適用しました`);
}

async function clearLocalFont(notify = true) {
  state.localFontFamily = "";
  state.localFontName = "";
  elements.fontFileName.textContent = "端末内のフォント";
  elements.fontClearButton.hidden = true;
  refreshShape();
  await fontStore.remove();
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

// Trimming while an IME is composing would cancel the conversion, so the field
// is only normalised once the text is committed.
function commitText() {
  const normalized = characters().join("");
  if (elements.textInput.value !== normalized) elements.textInput.value = normalized;
  refreshShape();
}

elements.textInput.addEventListener("input", (event) => { if (!event.isComposing) commitText(); });
elements.textInput.addEventListener("compositionend", commitText);
[elements.layout, elements.letterGap, elements.bold].forEach((control) => control.addEventListener("input", refreshShape));
["pose", "depth", "size", "perspective", "shade", "shadow", "shadowBlur", "lightAngle", "glow", "faceColor", "sideColor", "backgroundColor", "cameraMode", "startElevation", "middleElevation", "endElevation", "finalMove",
  "turns", "direction", "heading", "duration", "hold", "pauseSpin"].forEach((name) => elements[name].addEventListener("input", refresh));
elements.fontStyle.addEventListener("change", async () => {
  if (elements.fontStyle.value !== state.lastFontStyle && state.localFontName) await clearLocalFont(false);
  state.lastFontStyle = elements.fontStyle.value;
  refreshShape();
});
elements.fontFile.addEventListener("change", async () => {
  await loadLocalFont(elements.fontFile.files?.[0]);
  elements.fontFile.value = "";
});
elements.fontClearButton.addEventListener("click", () => clearLocalFont());
elements.outputSize.addEventListener("change", () => {
  MotionToolkit.resizeOutputCanvas(canvas, elements.outputSize.value, elements.stageDimensions);
  refresh();
});
renderer?.onRestored(() => player.render());

const restoredSettings = restoreSettings();
elements.textInput.value = characters().join("");
state.lastFontStyle = elements.fontStyle.value;
MotionToolkit.resizeOutputCanvas(canvas, elements.outputSize.value, elements.stageDimensions);
rebuildMesh();
updateLabels();
player.seek(Number(elements.imageTime.value));
restoreLocalFont(restoredSettings);
