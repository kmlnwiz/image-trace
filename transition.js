"use strict";

const TRANSITION_SETTINGS_KEY = "motion-lab:transition-settings:v1";
const MAX_LAYERS = 3;
const TURN = Math.PI * 2;

const element = (id) => document.querySelector(`#${id}`);
const elements = Object.fromEntries([
  "kind", "kindPicker", "direction", "directionPicker", "directionControl", "shape", "shapeControl", "count", "countValue", "countLabel", "countControl",
  "order", "orderControl", "stagger", "staggerValue", "staggerControl", "edge", "edgeControl", "centerX", "centerXValue", "centerY", "centerYValue", "centerControl",
  "sceneMode", "imageControls", "fileFrom", "fileTo", "sampleButton", "keyColor", "keyColorControl",
  "layerCount", "layerColors", "layerGap", "layerGapValue", "layerGapControl", "color1", "color2", "color3", "caption", "captionSize", "captionSizeValue", "captionColor", "captionControls",
  "lead", "leadValue", "coverTime", "coverTimeValue", "holdTime", "holdTimeValue", "easing", "shuffleButton",
  "leave", "openTime", "openTimeValue", "previewSpeed", "imageTime", "outputSize", "stageStatus", "stageDimensions",
].map((id) => [id, element(id)]));
const canvas = element("previewCanvas");
const context = canvas.getContext("2d");
const state = { seed: 20261225, scenes: [], player: null };

const SETTING_CONTROLS = ["kind", "direction", "shape", "count", "order", "stagger", "edge", "centerX", "centerY", "sceneMode", "keyColor", "layerCount", "layerGap",
  "color1", "color2", "color3", "caption", "captionSize", "captionColor", "lead", "coverTime", "holdTime", "easing", "leave", "openTime", "previewSpeed", "imageTime", "outputSize"];

// Which options each way of covering the screen has.
const KINDS = {
  slide: { label: "すべる", uses: ["direction", "edge"] },
  doors: { label: "扉", uses: ["direction", "edge"] },
  blinds: { label: "ブラインド", uses: ["direction", "count", "stagger"], countLabel: "板の数" },
  tiles: { label: "タイル", uses: ["shape", "count", "order", "stagger"], countLabel: "横の数" },
  iris: { label: "ひろがる", uses: ["shape", "center"] },
  clock: { label: "時計", uses: ["count", "center"], countLabel: "羽の数" },
  splash: { label: "しぶき", uses: ["count", "order", "stagger"], countLabel: "細かさ" },
};
const ARROWS = [["225", "左上へ"], ["270", "上へ"], ["315", "右上へ"], ["180", "左へ"], null, ["0", "右へ"], ["135", "左下へ"], ["90", "下へ"], ["45", "右下へ"]];

const seconds = (name) => Number(elements[name].value);
const coveredAt = () => seconds("lead") + seconds("coverTime");
const openAt = () => coveredAt() + seconds("holdTime");

const finish = MotionFinish.createFinish({
  // The middle hides the first scene; the finish uncovers the second one.
  getPlan: () => ({ end: openAt() + seconds("openTime"), finishStart: openAt(), fit: true }),
  onChange: () => refresh(),
  seek: (time, thenPlay) => player.seek(time, thenPlay),
});

function saveSettings() {
  const settings = { seed: state.seed, finish: finish.values() };
  SETTING_CONTROLS.forEach((name) => { settings[name] = elements[name].value; });
  MotionStorage.write(TRANSITION_SETTINGS_KEY, settings);
}

function restoreSettings() {
  const settings = MotionStorage.read(TRANSITION_SETTINGS_KEY);
  if (!settings || typeof settings !== "object") return;
  SETTING_CONTROLS.filter((name) => name !== "caption").forEach((name) => MotionStorage.restoreControl(elements[name], settings[name]));
  if (typeof settings.caption === "string") elements.caption.value = settings.caption;
  if (Number.isFinite(settings.seed)) state.seed = settings.seed;
  finish.restore(settings);
}

// --- the covered region ------------------------------------------------------
// Every transition is one growing region: empty at 0, the whole frame at 1. The
// covering colours are drawn inside it, and so is the scene that follows, which
// is why each kind only has to be described once.

function shapeSettings() {
  return {
    kind: elements.kind.value,
    angle: Number(elements.direction.value) * Math.PI / 180,
    shape: elements.shape.value,
    count: Number(elements.count.value),
    order: elements.order.value,
    stagger: Number(elements.stagger.value) / 100,
    edge: elements.edge.value,
    centerX: Number(elements.centerX.value) / 100,
    centerY: Number(elements.centerY.value) / 100,
    easing: elements.easing.value,
    seed: state.seed,
  };
}

// Progress of the part whose turn comes at `rank` (0 to 1).
function partProgress(progress, rank, { stagger, easing }) {
  return MotionToolkit.clamp(MotionToolkit.ease(progress * (1 + stagger * 3) - rank * stagger * 3, easing), 0, 1);
}

// Points along the front of a sliding edge, bulging within `amplitude`.
function edgeOffset(edge, position) {
  if (edge === "wave") return Math.sin(position * TURN * 2.5);
  if (edge === "zigzag") return Math.abs((position * 8) % 1 - 0.5) * 4 - 1;
  return 0;
}

// `radius` is how far the shape must reach in every direction, so all of them
// hide the same circle; pointed ones have to be drawn larger.
function addShape(path, shape, x, y, radius) {
  if (radius <= 0) return;
  if (shape === "circle") {
    path.moveTo(x + radius, y);
    path.arc(x, y, radius, 0, TURN);
    return;
  }
  const corners = shape === "star" ? 10 : 4;
  const outer = radius * (shape === "star" ? 2 : Math.SQRT2);
  const start = shape === "square" ? Math.PI / 4 : -Math.PI / 2;
  for (let index = 0; index < corners; index += 1) {
    const angle = start + index / corners * TURN;
    const length = shape === "star" && index % 2 ? radius : outer;
    path[index ? "lineTo" : "moveTo"](x + Math.cos(angle) * length, y + Math.sin(angle) * length);
  }
  path.closePath();
}

function regionPath(settings, width, height, progress) {
  const path = new Path2D();
  if (progress <= 0) return path;
  if (progress >= 1) {
    path.rect(0, 0, width, height);
    return path;
  }
  const { kind, angle, count, order } = settings;
  const [dx, dy] = [Math.cos(angle), Math.sin(angle)];
  // Half the frame's extent along the direction of travel and across it.
  const along = (Math.abs(dx) * width + Math.abs(dy) * height) / 2;
  const across = (Math.abs(dy) * width + Math.abs(dx) * height) / 2;
  const at = (u, v) => [width / 2 + dx * u - dy * v, height / 2 + dy * u + dx * v];
  const eased = MotionToolkit.clamp(MotionToolkit.ease(progress, settings.easing), 0, 1);

  // A slab from `from` up to a shaped front around `to`.
  const addSlab = (from, to, amplitude = 0) => {
    // Always wound the same way round, or two overlapping slabs would cancel out.
    const side = to < from ? -1 : 1;
    path.moveTo(...at(from, -across * side));
    const steps = amplitude ? 160 : 1;
    for (let index = 0; index <= steps; index += 1) {
      const position = (index / steps * 2 - 1) * side;
      path.lineTo(...at(to + amplitude * edgeOffset(settings.edge, (position + 1) / 2), across * position));
    }
    path.lineTo(...at(from, across * side));
    path.closePath();
  };
  const amplitude = settings.edge === "straight" ? 0 : Math.min(width, height) * 0.06;

  if (kind === "slide") {
    addSlab(-along - amplitude, MotionToolkit.lerp(-along - amplitude, along + amplitude, eased), amplitude);
  } else if (kind === "doors") {
    // Both fronts bulge the same way, so the doors interlock instead of clashing.
    const reach = (along + amplitude + 1) * eased;
    addSlab(-along - amplitude, -along - amplitude + reach, amplitude);
    addSlab(along + amplitude, along + amplitude - reach, amplitude);
  } else if (kind === "blinds") {
    const size = along * 2 / count;
    for (let index = 0; index < count; index += 1) {
      const grown = partProgress(progress, count > 1 ? index / (count - 1) : 0, settings);
      // Half a pixel of overlap hides the seam between finished slats.
      if (grown > 0) addSlab(-along + index * size, -along + index * size + size * grown + 0.5);
    }
  } else if (kind === "iris") {
    const [x, y] = [width * settings.centerX, height * settings.centerY];
    addShape(path, settings.shape, x, y, farthestCorner(x, y, width, height) * eased);
  } else if (kind === "clock") {
    const [x, y] = [width * settings.centerX, height * settings.centerY];
    const radius = farthestCorner(x, y, width, height) + 2;
    for (let index = 0; index < count; index += 1) {
      const start = index / count * TURN - Math.PI / 2;
      path.moveTo(x, y);
      path.arc(x, y, radius, start, start + eased / count * TURN);
      path.closePath();
    }
  } else {
    const splash = kind === "splash";
    const size = width / count;
    const rows = Math.ceil(height / size);
    const random = MotionToolkit.seededRandom(settings.seed);
    const middle = Math.hypot(count, rows) / 2;
    for (let row = 0; row < rows; row += 1) {
      for (let column = 0; column < count; column += 1) {
        const [first, second, third] = [random(), random(), random()];
        const x = (column + 0.5) * size;
        const y = (row + 0.5) * size;
        const rank = order === "random" ? first
          : order === "center" ? Math.hypot(column + 0.5 - count / 2, row + 0.5 - rows / 2) / middle
            : (column / Math.max(1, count - 1) + row / Math.max(1, rows - 1)) / 2;
        const grown = partProgress(progress, rank, settings);
        if (!grown) continue;
        if (splash) addBlob(path, x + (second - 0.5) * size * 0.8, y + (third - 0.5) * size * 0.8, size * 1.8 * grown, first * TURN);
        else addShape(path, settings.shape, x, y, (size * (settings.shape === "square" ? 0.5 : Math.SQRT1_2) + 0.5) * grown);
      }
    }
  }
  return path;
}

function farthestCorner(x, y, width, height) {
  return Math.hypot(Math.max(x, width - x), Math.max(y, height - y));
}

// A drop with an uneven rim; even its narrowest part covers its own cell.
function addBlob(path, x, y, radius, phase) {
  for (let index = 0; index < 28; index += 1) {
    const angle = index / 28 * TURN;
    const length = radius * (0.86 + 0.09 * Math.sin(angle * 3 + phase) + 0.05 * Math.sin(angle * 7 + phase * 2));
    path[index ? "lineTo" : "moveTo"](x + Math.cos(angle) * length, y + Math.sin(angle) * length);
  }
  path.closePath();
}

// --- drawing -------------------------------------------------------------------

function layerColors() {
  return [elements.color1, elements.color2, elements.color3].slice(0, Number(elements.layerCount.value)).map((input) => input.value);
}

function drawScene(index) {
  const { width, height } = canvas;
  // Without a background only the colours in between are left, to lay over a cut.
  if (MotionToolkit.hidesBackground()) {
    context.clearRect(0, 0, width, height);
    return;
  }
  if (elements.sceneMode.value === "color") {
    context.fillStyle = elements.keyColor.value;
    context.fillRect(0, 0, width, height);
    return;
  }
  const image = state.scenes[index].image;
  const [sourceWidth, sourceHeight] = [image.naturalWidth || image.width, image.naturalHeight || image.height];
  const scale = Math.max(width / sourceWidth, height / sourceHeight);
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, width, height);
  context.drawImage(image, (width - sourceWidth * scale) / 2, (height - sourceHeight * scale) / 2, sourceWidth * scale, sourceHeight * scale);
}

function drawCaption() {
  const text = elements.caption.value.trim();
  if (!text) return;
  const { width, height } = canvas;
  context.font = "800 100px sans-serif";
  const fitted = width * 0.9 / Math.max(1, context.measureText(text).width) * 100;
  context.font = `800 ${Math.min(fitted, height * Number(elements.captionSize.value) / 100)}px sans-serif`;
  context.fillStyle = elements.captionColor.value;
  context.textAlign = "center";
  context.textBaseline = "middle";
  context.fillText(text, width / 2, height / 2);
}

// Paints one after another, each inside its own region and each a little later.
function drawStack(paints, progress, backwards) {
  const gap = paints.length > 1 ? Number(elements.layerGap.value) / 100 : 0;
  const share = 1 / (1 + gap * (paints.length - 1));
  const settings = shapeSettings();
  paints.forEach((paint, index) => {
    const local = MotionToolkit.clamp((progress - index * gap * share) / share, 0, 1);
    // Backwards, the topmost paint is the first to go.
    const top = MotionToolkit.clamp((progress - (paints.length - 1 - index) * gap * share) / share, 0, 1);
    const region = regionPath(settings, canvas.width, canvas.height, backwards ? 1 - top : local);
    context.save();
    context.clip(region);
    paint();
    context.restore();
  });
}

function render(playhead) {
  const time = playhead * finish.end();
  const colors = layerColors();
  const fill = (color) => () => {
    context.fillStyle = color;
    context.fillRect(0, 0, canvas.width, canvas.height);
  };
  // The caption belongs to the last colour: it arrives and leaves with it.
  const top = () => {
    fill(colors.at(-1))();
    drawCaption();
  };
  const covers = [...colors.slice(0, -1).map(fill), top];
  if (time <= openAt()) {
    drawScene(0);
    drawStack(covers, (time - seconds("lead")) / seconds("coverTime"));
    return;
  }
  const progress = (time - openAt()) / seconds("openTime");
  if (elements.leave.value === "back") {
    drawScene(1);
    drawStack(covers, progress, true);
    return;
  }
  top();
  drawStack([...colors.slice(0, -1).reverse().map(fill), () => drawScene(1)], progress);
}

// --- pickers -------------------------------------------------------------------

// The hidden select keeps the value, so presets and section resets still work.
function choose(select, value) {
  select.value = value;
  select.dispatchEvent(new Event("change", { bubbles: true }));
}

function buildPickers() {
  elements.kindPicker.replaceChildren(...Object.entries(KINDS).map(([kind, { label }]) => {
    const button = document.createElement("button");
    button.type = "button";
    button.dataset.value = kind;
    const picture = document.createElement("canvas");
    picture.width = 128;
    picture.height = 80;
    const name = document.createElement("span");
    name.textContent = label;
    button.append(picture, name);
    button.addEventListener("click", () => choose(elements.kind, kind));
    return button;
  }));
  elements.directionPicker.replaceChildren(...ARROWS.map((arrow) => {
    if (!arrow) return document.createElement("i");
    const [angle, label] = arrow;
    const button = document.createElement("button");
    button.type = "button";
    button.dataset.value = angle;
    button.setAttribute("aria-label", label);
    button.innerHTML = `<svg viewBox="-12 -12 24 24" aria-hidden="true"><path d="M-8 0H8M2 -6L8 0L2 6" transform="rotate(${angle})" /></svg>`;
    button.addEventListener("click", () => choose(elements.direction, angle));
    return button;
  }));
}

// Each button is drawn by the transition itself, with the current options.
function drawKindPictures() {
  const accent = getComputedStyle(document.body).getPropertyValue("--tool-accent").trim();
  elements.kindPicker.querySelectorAll("button").forEach((button) => {
    const kind = button.dataset.value;
    const picture = button.querySelector("canvas");
    const target = picture.getContext("2d");
    target.fillStyle = "#dfe5e8";
    target.fillRect(0, 0, picture.width, picture.height);
    target.fillStyle = accent;
    const settings = { ...shapeSettings(), kind, easing: "linear", stagger: 0.3 };
    if (kind !== elements.kind.value) settings.count = { blinds: 5, tiles: 7, clock: 1, splash: 7 }[kind];
    target.fill(regionPath(settings, picture.width, picture.height, 0.55));
  });
}

function syncPicker(container, value) {
  container.querySelectorAll("button").forEach((button) => {
    button.classList.toggle("is-selected", button.dataset.value === value);
    button.setAttribute("aria-pressed", String(button.dataset.value === value));
  });
}

// --- panel --------------------------------------------------------------------

function updateLabels() {
  finish.update();
  const { uses, countLabel } = KINDS[elements.kind.value];
  ["direction", "shape", "count", "order", "stagger", "edge", "center"].forEach((name) => { elements[`${name}Control`].hidden = !uses.includes(name); });
  elements.countLabel.textContent = countLabel || "数";
  elements.countValue.value = elements.count.value;
  ["stagger", "centerX", "centerY", "layerGap", "captionSize"].forEach((name) => { elements[`${name}Value`].value = `${elements[name].value}%`; });
  ["lead", "coverTime", "holdTime", "openTime"].forEach((name) => { elements[`${name}Value`].value = `${seconds(name).toFixed(1)} 秒`; });
  const layers = Number(elements.layerCount.value);
  MotionPattern.syncPaletteRows([...elements.layerColors.children], layers);
  elements.layerGapControl.hidden = layers < 2;
  elements.captionControls.hidden = !elements.caption.value.trim();
  elements.imageControls.hidden = elements.sceneMode.value !== "image";
  elements.keyColorControl.hidden = elements.sceneMode.value !== "color";
  elements.shuffleButton.hidden = !(elements.kind.value === "splash" || (elements.kind.value === "tiles" && elements.order.value === "random"));
}

function updateStatus(playhead) {
  const time = playhead * finish.end();
  elements.stageStatus.textContent = time < seconds("lead") ? "前の場面" : time < coveredAt() ? "覆っている途中"
    : time <= openAt() ? "全面を覆った状態" : time < finish.end() - 0.001 ? "抜けている途中" : "次の場面";
}

const player = MotionToolkit.createPlayer({
  canvas,
  getDuration: finish.end,
  render,
  finish,
  onUpdate: updateStatus,
  onControlChange: saveSettings,
  getFileBase: () => `transition-${elements.kind.value}`,
});

function refresh() {
  updateLabels();
  syncPicker(elements.kindPicker, elements.kind.value);
  syncPicker(elements.directionPicker, elements.direction.value);
  drawKindPictures();
  saveSettings();
  player.update();
  player.render();
}

// --- scenes -------------------------------------------------------------------

function sampleScene(night) {
  const picture = document.createElement("canvas");
  picture.width = 1920;
  picture.height = 1200;
  const target = picture.getContext("2d");
  const sky = target.createLinearGradient(0, 0, 0, 1200);
  (night ? ["#101b3f", "#4a3f7d"] : ["#7fc7e8", "#fdf0cf"]).forEach((color, index) => sky.addColorStop(index, color));
  target.fillStyle = sky;
  target.fillRect(0, 0, 1920, 1200);
  target.fillStyle = night ? "#f6eec2" : "#fff6d8";
  target.beginPath();
  target.arc(night ? 1420 : 480, 330, night ? 105 : 140, 0, TURN);
  target.fill();
  if (night) {
    const random = MotionToolkit.seededRandom(5);
    for (let index = 0; index < 90; index += 1) target.fillRect(random() * 1920, random() * 700, 4, 4);
  }
  (night ? ["#2c2a5c", "#1b1b40", "#0e1026"] : ["#9ccf9a", "#5fae7c", "#2f7d5f"]).forEach((color, layer) => {
    target.fillStyle = color;
    target.beginPath();
    target.moveTo(0, 1200);
    for (let x = 0; x <= 1920; x += 20) target.lineTo(x, 720 + layer * 150 + Math.sin(x / (330 - layer * 60) + layer * 2) * (90 - layer * 20));
    target.lineTo(1920, 1200);
    target.fill();
  });
  return picture;
}

function showScene(index) {
  const { image, name, bytes } = state.scenes[index];
  const button = [elements.fileFrom, elements.fileTo][index];
  button.querySelector("strong").textContent = name;
  button.querySelector(".file-copy > span").textContent = bytes ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : "内蔵サンプル";
  const thumbnail = document.createElement("canvas");
  thumbnail.width = 92;
  thumbnail.height = 80;
  const [width, height] = [image.naturalWidth || image.width, image.naturalHeight || image.height];
  const scale = Math.max(92 / width, 80 / height);
  thumbnail.getContext("2d").drawImage(image, (92 - width * scale) / 2, (80 - height * scale) / 2, width * scale, height * scale);
  button.querySelector(".file-thumbnail").replaceChildren(thumbnail);
}

function setScene(index, scene) {
  if (state.scenes[index]?.url) URL.revokeObjectURL(state.scenes[index].url);
  state.scenes[index] = scene;
  showScene(index);
}

function useSamples() {
  setScene(0, { image: sampleScene(false), name: "昼" });
  setScene(1, { image: sampleScene(true), name: "夜" });
}

[elements.fileFrom, elements.fileTo].forEach((button, index) => {
  const input = element(index ? "fileToInput" : "fileFromInput");
  const load = async (file) => {
    if (!file) return;
    try {
      setScene(index, await MotionToolkit.loadImageFile(file));
      player.render();
      player.showToast("画像を読み込みました");
    } catch (error) {
      player.showToast(error.message);
    }
  };
  button.addEventListener("click", () => input.click());
  input.addEventListener("change", async () => {
    await load(input.files?.[0]);
    input.value = "";
  });
  ["dragenter", "dragover", "dragleave", "drop"].forEach((type) => button.addEventListener(type, (event) => {
    event.preventDefault();
    button.classList.toggle("is-dragging", type.startsWith("drage") || type === "dragover");
    if (type === "drop") load(event.dataTransfer?.files?.[0]);
  }));
});
elements.sampleButton.addEventListener("click", () => {
  useSamples();
  player.render();
});

SETTING_CONTROLS.filter((name) => !["previewSpeed", "imageTime", "outputSize"].includes(name)).forEach((name) => {
  elements[name].addEventListener(elements[name].tagName === "SELECT" ? "change" : "input", refresh);
});
// Choosing a way to cover the screen is easier while the screen is half covered.
["kind", "direction", "shape", "edge", "order"].forEach((name) => elements[name].addEventListener("change", () => {
  if (!player.state.isPlaying) player.seek(seconds("lead") + seconds("coverTime") * 0.55);
}));
elements.shuffleButton.addEventListener("click", () => {
  state.seed = Date.now() % 2147483647;
  refresh();
  player.showToast("配置をシャッフルしました");
});
elements.outputSize.addEventListener("change", () => {
  MotionToolkit.resizeOutputCanvas(canvas, elements.outputSize.value, elements.stageDimensions);
  refresh();
});

restoreSettings();
MotionToolkit.resizeOutputCanvas(canvas, elements.outputSize.value, elements.stageDimensions);
useSamples();
buildPickers();
updateLabels();
player.seek(Number(elements.imageTime.value));
refresh();

MotionHistory.register({
  save: saveSettings,
  restore() {
    restoreSettings();
    MotionToolkit.resizeOutputCanvas(canvas, elements.outputSize.value, elements.stageDimensions);
    refresh();
  },
});
