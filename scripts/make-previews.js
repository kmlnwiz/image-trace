"use strict";

// Films every tool and writes the looping previews the home page shows.
//
//   node scripts/make-previews.js                  all tools
//   node scripts/make-previews.js solid-kanji ...  only these
//
// Needs Node and Playwright (with Chromium). All lettering is filmed in one heavy
// font, fetched once into the system's temporary folder (or set PREVIEW_FONT to a
// font file), so the cards look the same whatever this machine has installed. A
// maintenance script: the site itself still has no dependencies and only ships
// the resulting files.
//
// Nothing here knows how a tool draws. It opens the page with default settings,
// drives the shared #timeline, and copies the preview canvas, so a new tool
// works without an entry below. An entry only tunes what is worth showing.
const fs = require("fs");
const http = require("http");
const os = require("os");
const path = require("path");
const { chromium } = require("playwright");

const ROOT = path.join(__dirname, "..");
const OUTPUT = path.join(ROOT, "previews");
const WIDTH = 576;
const HEIGHT = 360;
const FRAMES = 44;
const FRAME_MS = 70;
const HOLD_MS = 1300;
const QUALITY = 0.72;
const PARALLEL = 3;
const FONT_URL = "https://raw.githubusercontent.com/notofonts/noto-cjk/main/Sans/OTF/Japanese/NotoSansCJKjp-Black.otf";
const FONT_FILE = process.env.PREVIEW_FONT || path.join(os.tmpdir(), "motion-lab-preview-font.otf");
const FONT_PATH = "/__preview-font";

// controls: values to set first. range: the part of the timeline to film.
// loop: the clip joins itself, so the end neither repeats nor pauses.
// still: which moment (0 to 1) stands for the tool when motion is reduced.
// frames, quality: per-tool overrides for clips that come out too large.
// clicks: for tools without a timeline, one frame after each click.
const WIDE = { outputSize: "1920x1080" };
const SCENES = {
  "outline": { controls: { lineWidth: "14" } },
  "color-focus": { clicks: ["red", "orange", "yellow", "green", "cyan", "blue"].map((name) => `[data-family="${name}"]`), still: 0 },
  "radical-highlight": { controls: WIDE, clicks: [1, 2, 3, 4, 5, 6, 7].map((number) => `#strokePicker button:nth-child(${number})`), still: 1 },
  // Thousands of crayon strokes compress badly.
  "pencil-hatch": { frames: 24, quality: 0.45, still: 0.6 },
  "slide-puzzle": { controls: { sourceMode: "tiles", moveCount: "24", moveInterval: "0.3", moveDuration: "0.24" }, still: 0.4 },
  "text-dial": { still: 1 },
  "reverse-kanji": { controls: WIDE },
  "random-kanji": { controls: WIDE },
  "stroke-assemble": { controls: { regionSize: "84", stagger: "0.25" }, frames: 60, still: 0.25 },
  "solid-kanji": { controls: { size: "112" }, still: 0.6 },
  // Fewer cards and turns, so single flips can be followed on a small card.
  "memory-flip": { controls: { dummyPairCount: "2", matchTurnInterval: "2", revealTurn: "7" }, range: [0.05, 1], frames: 72, still: 0.6 },
  "word-conveyor": { loop: true },
  "grid-pulse": { loop: true },
  "color-grid": { loop: true },
  "gradient-loop": { loop: true },
  "stripe-drift": { loop: true },
  "noise-plasma": { loop: true },
  "transition": { controls: { lead: "0.3", outputSize: "1600x1000" }, still: 0.28 },
};
const SKIP = ["index"];

const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".webp": "image/webp" };

function serve() {
  return new Promise((resolve) => {
    const server = http.createServer((request, response) => {
      const { pathname } = new URL(request.url, "http://localhost");
      if (pathname === FONT_PATH) {
        response.writeHead(200, { "Content-Type": "font/otf" });
        fs.createReadStream(FONT_FILE).pipe(response);
        return;
      }
      const file = path.join(ROOT, decodeURIComponent(pathname));
      if (!file.startsWith(ROOT) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
        response.writeHead(404).end();
        return;
      }
      response.writeHead(200, { "Content-Type": MIME[path.extname(file)] || "application/octet-stream" });
      fs.createReadStream(file).pipe(response);
    }).listen(0, "127.0.0.1", () => resolve(server));
  });
}

async function fetchFont() {
  if (fs.existsSync(FONT_FILE)) return;
  const response = await fetch(FONT_URL);
  if (!response.ok) throw new Error(`The preview font could not be fetched (${response.status}). Set PREVIEW_FONT to a font file.`);
  fs.writeFileSync(FONT_FILE, Buffer.from(await response.arrayBuffer()));
}

function uint24(value) {
  return Buffer.from([value & 255, value >> 8 & 255, value >> 16 & 255]);
}

function chunk(name, payload) {
  const size = Buffer.alloc(4);
  size.writeUInt32LE(payload.length);
  return Buffer.concat([Buffer.from(name), size, payload, Buffer.alloc(payload.length % 2)]);
}

// The browser encodes each frame as a still WebP. An animated one is the same
// image data re-wrapped, so no encoder is needed here.
function imageChunks(webp) {
  const parts = [];
  for (let offset = 12; offset < webp.length;) {
    const name = webp.toString("latin1", offset, offset + 4);
    const size = webp.readUInt32LE(offset + 4);
    if (["VP8 ", "VP8L", "ALPH"].includes(name)) parts.push(chunk(name, webp.subarray(offset + 8, offset + 8 + size)));
    offset += 8 + size + size % 2;
  }
  return Buffer.concat(parts);
}

function animate(frames) {
  const size = Buffer.concat([uint24(WIDTH - 1), uint24(HEIGHT - 1)]);
  const body = Buffer.concat([
    Buffer.from("WEBP"),
    chunk("VP8X", Buffer.concat([Buffer.from([0x02, 0, 0, 0]), size])),
    chunk("ANIM", Buffer.from([255, 255, 255, 255, 0, 0])),
    ...frames.map(({ data, duration }) => chunk("ANMF", Buffer.concat([
      uint24(0), uint24(0), size, uint24(duration), Buffer.from([0x02]), imageChunks(data),
    ]))),
  ]);
  return chunk("RIFF", body);
}

async function film(context, origin, tool) {
  const scene = SCENES[tool] || {};
  const page = await context.newPage();
  page.on("pageerror", (error) => console.error(`${tool}: ${error.message}`));
  // Shuffled layouts must come out the same on every run.
  await page.addInitScript(() => {
    let seed = 7;
    Math.random = () => {
      seed = (seed * 16807) % 2147483647;
      return seed / 2147483647;
    };
    Date.now = () => 1700000000000;
  });
  // The font has to be there before the tool draws, as some keep what they drew.
  // Given as bytes it is ready at once, and only a blocking request comes in time.
  await page.addInitScript((fontPath) => {
    const request = new XMLHttpRequest();
    request.open("GET", fontPath, false);
    request.overrideMimeType("text/plain; charset=x-user-defined");
    request.send();
    document.fonts.add(new FontFace("Preview", Uint8Array.from(request.responseText, (letter) => letter.charCodeAt(0)).buffer, { weight: "100 900" }));
    const { get, set } = Object.getOwnPropertyDescriptor(CanvasRenderingContext2D.prototype, "font");
    Object.defineProperty(CanvasRenderingContext2D.prototype, "font", {
      configurable: true,
      get,
      set(value) {
        // Emoji keep their own font.
        set.call(this, /emoji/i.test(value) ? value : value.replace(/(\dpx)\s+.*$/, "$1 Preview, sans-serif"));
      },
    });
  }, FONT_PATH);
  await page.goto(`${origin}/${tool}.html`);
  // Kanji tools keep playback disabled until their stroke data has arrived.
  await page.waitForFunction(() => {
    const ready = document.querySelector("#playButton") || document.querySelector("#imageExportButton");
    return !ready?.disabled;
  }, null, { timeout: 30000 });
  // The rest on the last picture is added below, so the clip itself ends with
  // the motion.
  await page.evaluate((controls) => {
    const set = (id, value) => {
      const control = document.getElementById(id);
      if (!control) throw new Error(`#${id} does not exist`);
      if (control.type === "checkbox") control.checked = value;
      else control.value = value;
      control.dispatchEvent(new Event("input", { bubbles: true }));
      control.dispatchEvent(new Event("change", { bubbles: true }));
    };
    Object.entries(controls).forEach(([id, value]) => set(id, value));
    // A finish that only rests is left out; otherwise it lasts as long as it moves.
    if (!document.getElementById("finishOn")?.checked) return;
    const needed = Number(document.getElementById("finishLength").dataset.needed);
    if (needed < 0.1) set("finishOn", false);
    else set("finishLength", String(Math.ceil(needed * 10) / 10));
  }, scene.controls || {});
  await page.waitForTimeout(500);

  const grab = async (progress) => {
    const encoded = await page.evaluate(async ({ progress, width, height, quality }) => {
      if (progress !== null) {
        const timeline = document.querySelector("#timeline");
        // Finer than the slider's own step, so slow tools do not stutter.
        timeline.step = "any";
        timeline.value = String(progress * 1000);
        timeline.dispatchEvent(new Event("input", { bubbles: true }));
      }
      const source = document.querySelector("#previewCanvas, #kanjiCanvas, #dialCanvas, #reelCanvas");
      const target = document.createElement("canvas");
      target.width = width;
      target.height = height;
      const context = target.getContext("2d");
      context.imageSmoothingQuality = "high";
      // Outputs of another shape sit on their own background colour.
      context.fillStyle = "#ffffff";
      context.fillRect(0, 0, width, height);
      context.drawImage(source, 0, 0, 1, 1, 0, 0, width, height);
      const scale = Math.min(width / source.width, height / source.height);
      const drawnWidth = source.width * scale;
      const drawnHeight = source.height * scale;
      context.drawImage(source, (width - drawnWidth) / 2, (height - drawnHeight) / 2, drawnWidth, drawnHeight);
      return target.toDataURL("image/webp", quality).split(",")[1];
    }, { progress, width: WIDTH, height: HEIGHT, quality: scene.quality ?? QUALITY });
    return Buffer.from(encoded, "base64");
  };

  const frames = [];
  const add = (data, duration) => {
    const previous = frames.at(-1);
    if (previous?.data.equals(data)) previous.duration += duration;
    else frames.push({ data, duration });
  };
  let still = null;
  if (scene.clicks) {
    const last = scene.clicks.length - 1;
    for (const [index, selector] of scene.clicks.entries()) {
      await page.locator(selector).click();
      await page.waitForTimeout(400);
      const data = await grab(null);
      add(data, index === last ? HOLD_MS : 650);
      if (index === Math.round((scene.still ?? 1) * last)) still = data;
    }
  } else {
    const [from, to] = scene.range || [0, 1];
    const at = (position) => from + (to - from) * position;
    const count = scene.frames ?? FRAMES;
    const pace = Math.round(FRAME_MS * FRAMES / count);
    for (let index = 0; index < count; index += 1) {
      add(await grab(at(index / (scene.loop ? count : count - 1))), !scene.loop && index === count - 1 ? HOLD_MS : pace);
    }
    still = await grab(at(scene.still ?? 0.5));
  }
  await page.close();
  const animation = animate(frames);
  fs.writeFileSync(path.join(OUTPUT, `${tool}.webp`), animation);
  fs.writeFileSync(path.join(OUTPUT, `${tool}-still.webp`), still);
  console.log(`${tool}: ${frames.length} frames, ${Math.round(animation.length / 1024)} KB`);
}

(async function main() {
  const available = fs.readdirSync(ROOT).filter((file) => file.endsWith(".html"))
    .map((file) => file.slice(0, -5)).filter((tool) => !SKIP.includes(tool));
  const wanted = process.argv.slice(2).map((name) => name.replace(/\.html$/, ""));
  const unknown = wanted.filter((tool) => !available.includes(tool));
  if (unknown.length) throw new Error(`No such tool: ${unknown.join(", ")}`);
  const queue = wanted.length ? wanted : available;
  fs.mkdirSync(OUTPUT, { recursive: true });
  await fetchFont();
  const server = await serve();
  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" });
  const failed = [];
  await Promise.all(Array.from({ length: PARALLEL }, async () => {
    while (queue.length) {
      const tool = queue.shift();
      try {
        await film(context, `http://127.0.0.1:${server.address().port}`, tool);
      } catch (error) {
        failed.push(tool);
        console.error(`${tool}: ${error.message}`);
      }
    }
  }));
  await browser.close();
  server.close();
  if (failed.length) process.exitCode = 1;
})();
