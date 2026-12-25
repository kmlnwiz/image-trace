"use strict";

// What the tools that work on single strokes share: comparing stroke shapes,
// finding the parts of a character, and the grid that picks strokes.
(function exposeKanjiStrokes() {
  const SOURCE_SIZE = 1024;
  const SOURCE_BASELINE = 900;
  // The middle of the frame, in stroke units.
  const CHARACTER_CENTER = { x: SOURCE_SIZE / 2, y: SOURCE_BASELINE / 2 };
  // Shapes are compared on a grid of this many stroke units per cell.
  const CELL_SIZE = 10;
  const cellCanvas = document.createElement("canvas");
  const cellContext = cellCanvas.getContext("2d", { willReadFrequently: true });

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
  function partGroups(allStrokes, wanted) {
    const masks = allStrokes.map((stroke) => new Set(
      rasterCells([stroke], CHARACTER_CENTER, 0, 1, 4).map(([x, y]) => y * 4096 + x),
    ));
    const touching = masks.map((mask) => masks.map((other) => [...mask].some((cell) => other.has(cell))));
    const boundsOf = (group) => strokesBounds(group.map((index) => allStrokes[index]));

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
        [...group].sort((a, b) => allStrokes[a].bounds.cx - allStrokes[b].bounds.cx),
        [...group].sort((a, b) => allStrokes[a].bounds.cy - allStrokes[b].bounds.cy),
      ];
      orders.forEach((order) => order.forEach((_, count) => consider(order.slice(0, count))));
      group.forEach((index) => consider([...connectedTo(index, group)]));
      return best;
    };

    const groups = [allStrokes.map((_, index) => index)];
    while (groups.length < Math.min(wanted, allStrokes.length)) {
      const cut = groups.filter((group) => group.length > 1).map(bestCut)
        .reduce((best, candidate) => candidate.score > best.score ? candidate : best);
      groups.splice(groups.indexOf(cut.group), 1, ...cut.parts);
    }
    return groups;
  }

  function strokeColor(index) {
    return `hsl(${(index * 137.5 + 262) % 360} 62% 42%)`;
  }

  // The whole character in grey with some strokes picked out. Strokes before
  // `written` are darker, for pickers that mean "everything up to here".
  function strokeDrawing(strokes, own, written = 0) {
    const drawing = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    drawing.setAttribute("class", "stroke-drawing");
    drawing.setAttribute("viewBox", "0 -900 1024 1024");
    drawing.setAttribute("aria-hidden", "true");
    strokes.forEach((stroke, index) => {
      const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
      path.setAttribute("d", stroke.path);
      path.setAttribute("transform", "scale(1 -1)");
      if (own.includes(index)) path.setAttribute("class", "is-own");
      else if (index < written) path.setAttribute("class", "is-written");
      drawing.append(path);
    });
    return drawing;
  }

  // Each button is a tiny drawing of its stroke, because a stroke number alone
  // tells nobody which stroke it is. The badge and colour both follow colorIndex.
  function renderStrokeGrid(grid, strokes, { colorIndex, label, isSelected, onToggle, writtenBefore = false }) {
    // Rebuilding the buttons would otherwise throw keyboard users out of the grid.
    const focused = [...grid.children].indexOf(document.activeElement);
    grid.replaceChildren(...strokes.map((stroke, index) => {
      const button = document.createElement("button");
      button.type = "button";
      button.style.setProperty("--piece-color", strokeColor(colorIndex(index)));
      button.classList.toggle("is-selected", isSelected(index));
      button.setAttribute("aria-pressed", String(isSelected(index)));
      button.setAttribute("aria-label", label(index));
      const drawing = strokeDrawing(strokes, [index], writtenBefore ? index : 0);
      const badge = document.createElement("small");
      badge.textContent = String(colorIndex(index) + 1);
      button.append(drawing, badge);
      button.addEventListener("click", () => onToggle(index));
      return button;
    }));
    if (focused >= 0) grid.children[focused]?.focus({ preventScroll: true });
  }

  window.KanjiStrokes = { CELL_SIZE, CHARACTER_CENTER, rasterCells, strokesBounds, partGroups, strokeColor, strokeDrawing, renderStrokeGrid };
})();
