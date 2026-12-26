"use strict";

// Undo and redo for every tool. A tool hands over how to save its settings and how
// to take them back in; this file notices when they changed, keeps the versions
// and mounts the two buttons. Pictures and fonts that were loaded are not settings.
(function exposeMotionHistory() {
  const LIMIT = 100;
  const QUIET_MS = 350;
  // Where the preview stands and how fast it runs is not worth a step of its own.
  const IGNORED = ["imageTime", "previewSpeed", "localFontName", "selectedPanel"];

  let tool = null;
  let settingsKey = "";
  let current = null;
  let past = [];
  let future = [];
  let timer = 0;
  let isPressed = false;
  // Whatever a tool saves before the first touch, or while it takes settings back
  // in, belongs to the version it already has.
  let isWatching = false;
  let buttons = null;

  const snapshot = () => MotionStorage.capture(tool.save);

  function essence(version) {
    const settings = { ...JSON.parse(version) };
    IGNORED.forEach((name) => { delete settings[name]; });
    return JSON.stringify(settings);
  }

  function refreshButtons() {
    if (!buttons) return;
    buttons.undo.disabled = !past.length;
    buttons.redo.disabled = !future.length;
  }

  function watch() {
    if (!tool || isWatching) return;
    current = snapshot();
    isWatching = true;
  }

  function commit() {
    window.clearTimeout(timer);
    timer = 0;
    if (!isWatching) return;
    const next = snapshot();
    if (essence(next) !== essence(current)) {
      past = [...past, current].slice(-LIMIT);
      future = [];
      refreshButtons();
    }
    current = next;
  }

  // One drag or one burst of typing is one step, so it waits for a pause.
  function schedule() {
    window.clearTimeout(timer);
    timer = window.setTimeout(() => (isPressed || tool.isBusy?.() ? schedule() : commit()), QUIET_MS);
  }

  function step(from, to) {
    if (!tool || document.body.hasAttribute("data-exporting")) return;
    if (timer) commit();
    const stack = from();
    if (!stack.length) return;
    const now = snapshot();
    const version = stack.pop();
    to().push(now);
    const kept = JSON.parse(now);
    const settings = { ...JSON.parse(version) };
    IGNORED.forEach((name) => { if (name in kept) settings[name] = kept[name]; });
    isWatching = false;
    MotionStorage.write(settingsKey, settings);
    tool.restore();
    window.dispatchEvent(new Event("motion-lab:restored"));
    refreshButtons();
  }

  const undo = () => step(() => past, () => future);
  const redo = () => step(() => future, () => past);

  function isTyping() {
    const active = document.activeElement;
    return active?.tagName === "TEXTAREA" || (active?.tagName === "INPUT" && active.type === "text");
  }

  function makeButton(label, icon, action) {
    const button = document.createElement("button");
    button.type = "button";
    button.title = label;
    button.setAttribute("aria-label", label);
    button.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${icon}" /></svg>`;
    button.addEventListener("click", action);
    return button;
  }

  // Called by tool-ui.js, which knows the key of the page.
  function mount(key) {
    if (!tool) return null;
    settingsKey = key;
    const group = document.createElement("div");
    group.className = "tool-history";
    buttons = {
      undo: makeButton("元に戻す（Ctrl+Z）", "M9 5L4 10L9 15M4 10H14A5 5 0 0 1 14 20H9", undo),
      redo: makeButton("やり直す（Ctrl+Shift+Z）", "M15 5L20 10L15 15M20 10H10A5 5 0 0 0 10 20H15", redo),
    };
    group.append(buttons.undo, buttons.redo);
    refreshButtons();
    return group;
  }

  window.addEventListener("motion-lab:write", (event) => { if (event.detail === settingsKey && isWatching) schedule(); });
  window.addEventListener("pointerdown", () => { isPressed = true; watch(); }, true);
  ["pointerup", "pointercancel"].forEach((name) => window.addEventListener(name, () => { isPressed = false; }, true));
  window.addEventListener("keydown", (event) => {
    watch();
    const key = event.key.toLowerCase();
    // A text field has an undo of its own.
    if (!(event.ctrlKey || event.metaKey) || event.altKey || !["z", "y"].includes(key) || isTyping()) return;
    event.preventDefault();
    if (key === "y" || event.shiftKey) redo();
    else undo();
  }, true);

  window.MotionHistory = {
    // save() writes the settings through MotionStorage, restore() reads them and
    // redraws, isBusy() is true while the tool is still loading what it was asked for.
    register(methods) { tool = methods; },
    mount,
  };
})();
