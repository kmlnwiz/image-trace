"use strict";

const OUTPUT_WIDTH = 1600;
const OUTPUT_HEIGHT = 1000;
const PROCESS_LIMIT = 760;
const ALPHA_THRESHOLD = 12;
const OUTLINE_SETTINGS_KEY = "motion-lab:outline-settings:v1";

const elements = {
  canvas: document.querySelector("#previewCanvas"),
  canvasShell: document.querySelector("#canvasShell"),
  fileInput: document.querySelector("#fileInput"),
  sampleButton: document.querySelector("#sampleButton"),
  fileName: document.querySelector("#fileName"),
  fileMeta: document.querySelector("#fileMeta"),
  fileSummary: document.querySelector("#fileSummary"),
  imageStatus: document.querySelector("#imageStatus"),
  imageDimensions: document.querySelector("#imageDimensions"),
  pointCount: document.querySelector("#pointCount"),
  lineWidth: document.querySelector("#lineWidth"),
  lineWidthValue: document.querySelector("#lineWidthValue"),
  lineColor: document.querySelector("#lineColor"),
  lineColorValue: document.querySelector("#lineColorValue"),
  opacity: document.querySelector("#opacity"),
  opacityValue: document.querySelector("#opacityValue"),
  backgroundColor: document.querySelector("#backgroundColor"),
  backgroundColorValue: document.querySelector("#backgroundColorValue"),
  originButton: document.querySelector("#originButton"),
  originValue: document.querySelector("#originValue"),
  originHint: document.querySelector("#originHint"),
  fitButton: document.querySelector("#fitButton"),
  previewSpeed: document.querySelector("#previewSpeed"),
  tailFrom: document.querySelector("#tailFrom"),
  tailTo: document.querySelector("#tailTo"),
  headFrom: document.querySelector("#headFrom"),
  headTo: document.querySelector("#headTo"),
  swapRangeButton: document.querySelector("#swapRangeButton"),
  presetButtons: [...document.querySelectorAll(".preset-button")],
  duration: document.querySelector("#duration"),
  durationValue: document.querySelector("#durationValue"),
  easing: document.querySelector("#easing"),
  outputSize: document.querySelector("#outputSize"),
  stageDimensions: document.querySelector("#stageDimensions"),
};

const context = elements.canvas.getContext("2d");

const state = {
  image: null,
  imageName: "sample-shape.png",
  imageBytes: 0,
  processWidth: 0,
  processHeight: 0,
  contour: [],
  cumulative: [],
  totalLength: 0,
  bounds: null,
  transform: null,
  isPickingOrigin: false,
};

let player = null;

const finish = MotionFinish.createFinish({
  getPlan() {
    const end = Number(elements.duration.value);
    return goesRound() ? { end, finishStart: end, loops: true } : { end };
  },
  onChange() {
    saveOutlineSettings();
    player.update();
  },
  seek: (seconds, thenPlay) => player.seek(seconds, thenPlay),
});

// Both ends of the line move on by the same whole number of rounds, so it comes
// back to where it began.
function goesRound() {
  const tail = Number(elements.tailTo.value) - Number(elements.tailFrom.value);
  const head = Number(elements.headTo.value) - Number(elements.headFrom.value);
  return tail === head && tail !== 0 && tail % 100 === 0;
}

function saveOutlineSettings() {
  const activePreset = elements.presetButtons.find((button) => button.classList.contains("is-active"));
  MotionStorage.write(OUTLINE_SETTINGS_KEY, {
    lineWidth: elements.lineWidth.value,
    lineColor: elements.lineColor.value,
    opacity: elements.opacity.value,
    backgroundColor: elements.backgroundColor.value,
    tailFrom: elements.tailFrom.value,
    tailTo: elements.tailTo.value,
    headFrom: elements.headFrom.value,
    headTo: elements.headTo.value,
    duration: elements.duration.value,
    easing: elements.easing.value,
    previewSpeed: elements.previewSpeed.value,
    outputSize: elements.outputSize.value,
    finish: finish.values(),
    preset: activePreset?.dataset.preset || null,
  });
}

function restoreOutlineSettings() {
  const settings = MotionStorage.read(OUTLINE_SETTINGS_KEY);
  if (!settings || typeof settings !== "object") return;

  const controls = {
    lineWidth: elements.lineWidth,
    lineColor: elements.lineColor,
    opacity: elements.opacity,
    backgroundColor: elements.backgroundColor,
    tailFrom: elements.tailFrom,
    tailTo: elements.tailTo,
    headFrom: elements.headFrom,
    headTo: elements.headTo,
    duration: elements.duration,
    easing: elements.easing,
    previewSpeed: elements.previewSpeed,
    outputSize: elements.outputSize,
  };
  Object.entries(controls).forEach(([name, control]) => MotionStorage.restoreControl(control, settings[name]));
  finish.restore(settings, settings.duration);

  const presetNames = new Set(elements.presetButtons.map((button) => button.dataset.preset));
  elements.presetButtons.forEach((button) => {
    button.classList.toggle("is-active", presetNames.has(settings.preset) && button.dataset.preset === settings.preset);
  });
  elements.lineWidthValue.value = `${elements.lineWidth.value} px`;
  elements.lineColorValue.value = elements.lineColor.value.toUpperCase();
  elements.opacityValue.value = `${elements.opacity.value}%`;
  elements.backgroundColorValue.value = elements.backgroundColor.value.toUpperCase();
  elements.durationValue.value = `${Number(elements.duration.value).toFixed(1)} 秒`;
  player.update();
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function lerp(start, end, amount) {
  return start + (end - start) * amount;
}

function ease(progress) {
  const t = clamp(progress, 0, 1);
  switch (elements.easing.value) {
    case "easeIn":
      return t * t * t;
    case "easeOut":
      return 1 - Math.pow(1 - t, 3);
    case "easeInOut":
      return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
    default:
      return t;
  }
}

function getRangeValues(progress) {
  const eased = ease(progress);
  return {
    tail: lerp(Number(elements.tailFrom.value), Number(elements.tailTo.value), eased),
    head: lerp(Number(elements.headFrom.value), Number(elements.headTo.value), eased),
  };
}

function setStatus(message, isWarning = false) {
  elements.imageStatus.lastElementChild.textContent = message;
  elements.imageStatus.classList.toggle("is-warning", isWarning);
}

function rebuildContourMetrics() {
  state.cumulative = [0];
  let total = 0;
  for (let index = 0; index < state.contour.length; index += 1) {
    const a = state.contour[index];
    const b = state.contour[(index + 1) % state.contour.length];
    total += Math.hypot(b.x - a.x, b.y - a.y);
    state.cumulative.push(total);
  }
  state.totalLength = total;
  state.bounds = OutlineTrace.bounds(state.contour);
  state.transform = calculateTransform();
  elements.pointCount.value = `${state.contour.length.toLocaleString("ja-JP")} 点`;
}

function calculateTransform() {
  if (!state.bounds) return null;
  const width = Math.max(1, state.bounds.maxX - state.bounds.minX);
  const height = Math.max(1, state.bounds.maxY - state.bounds.minY);
  const margin = 92;
  const outputWidth = elements.canvas.width;
  const outputHeight = elements.canvas.height;
  const scale = Math.min((outputWidth - margin * 2) / width, (outputHeight - margin * 2) / height);
  return {
    scale,
    x: (outputWidth - width * scale) / 2 - state.bounds.minX * scale,
    y: (outputHeight - height * scale) / 2 - state.bounds.minY * scale,
  };
}

async function processImage(image, fileName, fileBytes = 0) {
  const scale = Math.min(1, PROCESS_LIMIT / Math.max(image.naturalWidth, image.naturalHeight));
  const width = Math.max(1, Math.round(image.naturalWidth * scale));
  const height = Math.max(1, Math.round(image.naturalHeight * scale));
  const processingCanvas = document.createElement("canvas");
  processingCanvas.width = width;
  processingCanvas.height = height;
  const processingContext = processingCanvas.getContext("2d", { willReadFrequently: true });
  processingContext.clearRect(0, 0, width, height);
  processingContext.drawImage(image, 0, 0, width, height);
  const pixels = processingContext.getImageData(0, 0, width, height).data;
  const mask = new Uint8Array(width * height);
  let transparentPixels = 0;

  for (let index = 0; index < mask.length; index += 1) {
    const alpha = pixels[index * 4 + 3];
    mask[index] = alpha >= ALPHA_THRESHOLD ? 1 : 0;
    if (alpha < 250) transparentPixels += 1;
  }

  const component = OutlineTrace.findLargestComponent(mask, width, height);
  if (!component.length) throw new Error("不透明な要素を検出できませんでした");

  const rawContour = OutlineTrace.buildOuterContour(component, width, height);
  if (rawContour.length < 4) throw new Error("輪郭を作成できませんでした");

  state.image = image;
  state.imageName = fileName;
  state.imageBytes = fileBytes;
  state.processWidth = width;
  state.processHeight = height;
  state.contour = OutlineTrace.smooth(OutlineTrace.simplify(rawContour), 2);
  rebuildContourMetrics();
  updateImageUI(transparentPixels > 0);
  player.reset();
}

function updateImageUI(hasTransparency) {
  elements.fileName.textContent = state.imageName;
  elements.fileMeta.textContent = state.imageBytes
    ? `${(state.imageBytes / 1024).toFixed(state.imageBytes > 1024 * 1024 ? 0 : 1)} KB`
    : "内蔵サンプル";
  elements.imageDimensions.textContent = `${state.image.naturalWidth} × ${state.image.naturalHeight}`;
  setStatus(hasTransparency ? "最大要素の輪郭を検出" : "透過部分がありません", !hasTransparency);

  const oldThumbnail = elements.fileSummary.querySelector("img");
  if (oldThumbnail) oldThumbnail.remove();
  const thumbnail = new Image();
  thumbnail.src = state.image.src;
  thumbnail.alt = "";
  elements.fileSummary.querySelector(".file-thumbnail").append(thumbnail);
}

// Largest cumulative index that is still behind `wrapped`, so the vertex just
// ahead of a distance is always `result + 1`.
function segmentIndexAt(wrapped) {
  let low = 0;
  let high = state.cumulative.length - 1;
  while (low < high - 1) {
    const middle = Math.floor((low + high) / 2);
    if (state.cumulative[middle] <= wrapped) low = middle;
    else high = middle;
  }
  return low;
}

function pointAtDistance(distance) {
  const wrapped = ((distance % state.totalLength) + state.totalLength) % state.totalLength;
  const low = segmentIndexAt(wrapped);
  const start = state.contour[low % state.contour.length];
  const end = state.contour[(low + 1) % state.contour.length];
  const segmentLength = state.cumulative[low + 1] - state.cumulative[low] || 1;
  const amount = (wrapped - state.cumulative[low]) / segmentLength;
  return { x: lerp(start.x, end.x, amount), y: lerp(start.y, end.y, amount) };
}

function traceDistanceRange(ctx, fromDistance, toDistance) {
  if (!state.totalLength || toDistance <= fromDistance) return;
  // Stroking more than one lap produces the same pixels, so a range is capped
  // at a single lap. The walk then steps from vertex to vertex by index and
  // wraps with a modulo. Rebuilding lap boundaries by dividing distances used
  // to land a hair off the boundary once the range crossed the origin, which
  // put the vertex scan in the wrong lap: it found nothing and the frame was
  // stroked as one straight chord instead of the outline.
  const span = Math.min(toDistance - fromDistance, state.totalLength);
  const count = state.contour.length;
  const start = pointAtDistance(fromDistance);
  ctx.moveTo(start.x, start.y);

  const wrapped = ((fromDistance % state.totalLength) + state.totalLength) % state.totalLength;
  let index = segmentIndexAt(wrapped) + 1;
  let ahead = state.cumulative[index] - wrapped;

  // A span never exceeds one lap, so the contour is visited at most once.
  for (let step = 0; step < count && ahead < span; step += 1) {
    const vertex = index % count;
    ctx.lineTo(state.contour[vertex].x, state.contour[vertex].y);
    ahead += state.cumulative[vertex + 1] - state.cumulative[vertex];
    index = vertex + 1;
  }

  const end = pointAtDistance(fromDistance + span);
  ctx.lineTo(end.x, end.y);
}

function resizeOutputCanvas() {
  MotionToolkit.resizeOutputCanvas(elements.canvas, elements.outputSize.value, elements.stageDimensions, OUTPUT_WIDTH, OUTPUT_HEIGHT);
  state.transform = calculateTransform();
}

function render(playhead) {
  context.save();
  context.setTransform(1, 0, 0, 1, 0, 0);
  MotionToolkit.paintBackground(context, elements.backgroundColor.value);

  if (!state.image || !state.transform || !state.contour.length) {
    context.restore();
    return;
  }

  const transform = state.transform;
  context.setTransform(transform.scale, 0, 0, transform.scale, transform.x, transform.y);

  const sourceOpacity = Number(elements.opacity.value) / 100;
  if (sourceOpacity > 0) {
    context.save();
    context.globalAlpha = sourceOpacity;
    context.drawImage(state.image, 0, 0, state.processWidth, state.processHeight);
    context.restore();
  }

  const range = getRangeValues(playhead);
  const from = Math.min(range.tail, range.head) * state.totalLength / 100;
  const to = Math.max(range.tail, range.head) * state.totalLength / 100;

  context.beginPath();
  traceDistanceRange(context, from, to);
  context.lineWidth = Number(elements.lineWidth.value) / transform.scale;
  context.lineCap = "round";
  context.lineJoin = "round";
  context.strokeStyle = elements.lineColor.value;
  context.stroke();

  if (state.isPickingOrigin) {
    const start = state.contour[0];
    const markerRadius = 11 / transform.scale;
    context.beginPath();
    context.arc(start.x, start.y, markerRadius, 0, Math.PI * 2);
    context.fillStyle = "#ffffff";
    context.fill();
    context.lineWidth = 4 / transform.scale;
    context.strokeStyle = "#de6d4f";
    context.stroke();
  }

  context.restore();
}

function toggleOriginPicker(force) {
  state.isPickingOrigin = typeof force === "boolean" ? force : !state.isPickingOrigin;
  document.querySelector(".origin-section").classList.toggle("is-selecting", state.isPickingOrigin);
  elements.canvasShell.classList.toggle("is-picking", state.isPickingOrigin);
  elements.originHint.hidden = !state.isPickingOrigin;
  elements.originButton.setAttribute("aria-pressed", String(state.isPickingOrigin));
  elements.originButton.lastChild.textContent = state.isPickingOrigin ? " 選択を終了" : " 始点を選択";
  player.render();
}

function selectOriginFromCanvas(event) {
  if (!state.isPickingOrigin || !state.transform || !state.contour.length) return;
  const rect = elements.canvas.getBoundingClientRect();
  const canvasX = (event.clientX - rect.left) * elements.canvas.width / rect.width;
  const canvasY = (event.clientY - rect.top) * elements.canvas.height / rect.height;
  const x = (canvasX - state.transform.x) / state.transform.scale;
  const y = (canvasY - state.transform.y) / state.transform.scale;

  let closestIndex = 0;
  let closestDistance = Infinity;
  state.contour.forEach((point, index) => {
    const distance = (point.x - x) ** 2 + (point.y - y) ** 2;
    if (distance < closestDistance) {
      closestDistance = distance;
      closestIndex = index;
    }
  });

  const previousOriginDistance = state.cumulative[closestIndex] || 0;
  state.contour = [...state.contour.slice(closestIndex), ...state.contour.slice(0, closestIndex)];
  rebuildContourMetrics();
  elements.originValue.value = `${(previousOriginDistance / state.totalLength * 100).toFixed(1)}%`;
  toggleOriginPicker(false);
  player.render();
  player.showToast("輪郭の始点を更新しました");
}

function applyPreset(name) {
  const values = {
    draw: [0, 0, 0, 100],
    loop: [0, 100, 18, 118],
    expand: [0, 100, 0, 200],
  }[name];
  if (!values) return;
  [elements.tailFrom.value, elements.tailTo.value, elements.headFrom.value, elements.headTo.value] = values;
  // Round and round it should run evenly, without slowing down once a lap.
  if (name === "loop") elements.easing.value = "linear";
  elements.presetButtons.forEach((button) => button.classList.toggle("is-active", button.dataset.preset === name));
  player.reset();
  saveOutlineSettings();
}

function clearPresetSelection() {
  elements.presetButtons.forEach((button) => button.classList.remove("is-active"));
}

function makeSampleImage() {
  const canvas = document.createElement("canvas");
  canvas.width = 960;
  canvas.height = 720;
  const ctx = canvas.getContext("2d");

  ctx.fillStyle = "#f5f7f8";
  ctx.beginPath();
  ctx.moveTo(170, 365);
  ctx.bezierCurveTo(190, 175, 390, 95, 568, 188);
  ctx.bezierCurveTo(680, 247, 743, 396, 672, 510);
  ctx.bezierCurveTo(598, 628, 402, 642, 270, 548);
  ctx.bezierCurveTo(205, 502, 158, 445, 170, 365);
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = "#de6d4f";
  ctx.beginPath();
  ctx.arc(788, 198, 46, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = "#14b89a";
  ctx.fillRect(766, 530, 76, 76);

  const image = new Image();
  return new Promise((resolve, reject) => {
    image.onload = () => resolve(image);
    image.onerror = reject;
    image.src = canvas.toDataURL("image/png");
  });
}

async function loadFile(file) {
  if (!file || !file.type.startsWith("image/")) {
    player.showToast("画像ファイルを選択してください");
    return;
  }

  const url = URL.createObjectURL(file);
  const image = new Image();
  image.onload = async () => {
    try {
      await processImage(image, file.name, file.size);
      player.showToast("最大の要素から輪郭を作成しました");
    } catch (error) {
      player.showToast(error.message || "画像を処理できませんでした");
    } finally {
      URL.revokeObjectURL(url);
    }
  };
  image.onerror = () => {
    URL.revokeObjectURL(url);
    player.showToast("画像を読み込めませんでした");
  };
  image.src = url;
}

player = MotionToolkit.createPlayer({
  canvas: elements.canvas,
  getDuration: () => finish.end(),
  finish,
  isReady: () => state.contour.length > 0,
  render,
  onUpdate: () => { document.querySelector("#finishAtControl").hidden = goesRound(); },
  onControlChange: saveOutlineSettings,
  getFileBase: () => `${state.imageName.replace(/\.[^.]+$/, "") || "outline"}-outline`,
});

elements.fileInput.addEventListener("change", () => {
  const [file] = elements.fileInput.files;
  loadFile(file);
  elements.fileInput.value = "";
});

elements.fileSummary.addEventListener("click", () => elements.fileInput.click());

["dragenter", "dragover"].forEach((eventName) => {
  elements.fileSummary.addEventListener(eventName, (event) => {
    event.preventDefault();
    elements.fileSummary.classList.add("is-dragging");
    if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
  });
});

["dragleave", "drop"].forEach((eventName) => {
  elements.fileSummary.addEventListener(eventName, (event) => {
    event.preventDefault();
    elements.fileSummary.classList.remove("is-dragging");
  });
});

elements.fileSummary.addEventListener("drop", (event) => loadFile(event.dataTransfer?.files?.[0]));

elements.sampleButton.addEventListener("click", async () => {
  const image = await makeSampleImage();
  await processImage(image, "sample-shape.png");
  player.showToast("サンプル画像を読み込みました");
});

elements.originButton.addEventListener("click", () => toggleOriginPicker());
elements.canvas.addEventListener("click", selectOriginFromCanvas);
elements.fitButton.addEventListener("click", () => {
  player.reset();
});

elements.presetButtons.forEach((button) => {
  button.addEventListener("click", () => applyPreset(button.dataset.preset));
});

[elements.tailFrom, elements.tailTo, elements.headFrom, elements.headTo].forEach((input) => {
  input.addEventListener("input", () => {
    clearPresetSelection();
    saveOutlineSettings();
    player.render();
  });
});

elements.swapRangeButton.addEventListener("click", () => {
  [elements.tailFrom.value, elements.headFrom.value] = [elements.headFrom.value, elements.tailFrom.value];
  [elements.tailTo.value, elements.headTo.value] = [elements.headTo.value, elements.tailTo.value];
  clearPresetSelection();
  saveOutlineSettings();
  player.render();
});

elements.lineWidth.addEventListener("input", () => {
  elements.lineWidthValue.value = `${elements.lineWidth.value} px`;
  saveOutlineSettings();
  player.render();
});

elements.lineColor.addEventListener("input", () => {
  elements.lineColorValue.value = elements.lineColor.value.toUpperCase();
  saveOutlineSettings();
  player.render();
});

elements.opacity.addEventListener("input", () => {
  elements.opacityValue.value = `${elements.opacity.value}%`;
  saveOutlineSettings();
  player.render();
});

elements.backgroundColor.addEventListener("input", () => {
  elements.backgroundColorValue.value = elements.backgroundColor.value.toUpperCase();
  saveOutlineSettings();
  player.render();
});

elements.duration.addEventListener("input", () => {
  elements.durationValue.value = `${Number(elements.duration.value).toFixed(1)} 秒`;
  saveOutlineSettings();
  player.update();
});

elements.easing.addEventListener("change", () => {
  saveOutlineSettings();
  player.render();
});
elements.outputSize.addEventListener("change", () => {
  resizeOutputCanvas();
  saveOutlineSettings();
  player.render();
});

window.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && state.isPickingOrigin) toggleOriginPicker(false);
});

(async function init() {
  try {
    restoreOutlineSettings();
    resizeOutputCanvas();
    const image = await makeSampleImage();
    await processImage(image, "sample-shape.png");
  } catch (error) {
    player.showToast("初期プレビューを作成できませんでした");
    console.error(error);
  }
})();

MotionHistory.register({
  save: saveOutlineSettings,
  restore() {
    restoreOutlineSettings();
    resizeOutputCanvas();
    player.render();
  },
});
