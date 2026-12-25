"use strict";

// Solids with flat faces, shared by Dice Type and Twist Cube: the geometry, the
// way a solid unfolds into its net, a small WebGL renderer that puts a drawn
// picture on every face, and the net the faces are picked on.
window.SolidMesh = (() => {
  const TURN = Math.PI * 2;

  // --- vectors and quaternions [x, y, z, w] -----------------------------------

  const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
  const subtract = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const scale = (a, amount) => [a[0] * amount, a[1] * amount, a[2] * amount];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const normalize = (a) => scale(a, 1 / (Math.hypot(...a) || 1));
  const mean = (points) => scale(points.reduce(add, [0, 0, 0]), 1 / points.length);
  const IDENTITY = [0, 0, 0, 1];

  function axisAngle(axis, angle) {
    const [x, y, z] = scale(normalize(axis), Math.sin(angle / 2));
    return [x, y, z, Math.cos(angle / 2)];
  }

  // The rotation `b` followed by `a`.
  function multiply(a, b) {
    return [
      a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
      a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
      a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
      a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
    ];
  }

  function rotate(q, v) {
    const t = scale(cross(q, v), 2);
    return add(add(v, scale(t, q[3])), cross(q, t));
  }

  function slerp(a, b, amount) {
    let cosine = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];
    const target = cosine < 0 ? b.map((value) => -value) : b;
    cosine = Math.min(1, Math.abs(cosine));
    const angle = Math.acos(cosine);
    const sine = Math.sin(angle);
    const [from, to] = sine < 1e-5 ? [1 - amount, amount] : [Math.sin((1 - amount) * angle) / sine, Math.sin(amount * angle) / sine];
    return a.map((value, index) => value * from + target[index] * to);
  }

  // The rotation that brings `right`, `up` and `normal` onto the x, y and z axes.
  function facing(right, up, normal) {
    const [[a, b, c], [d, e, f], [g, h, i]] = [right, up, normal];
    const trace = a + e + i;
    let q;
    if (trace > 0) q = [h - f, c - g, d - b, trace + 1];
    else if (a > e && a > i) q = [1 + a - e - i, b + d, c + g, h - f];
    else if (e > i) q = [b + d, 1 + e - a - i, f + h, c - g];
    else q = [c + g, f + h, 1 + i - a - e, d - b];
    const length = Math.hypot(...q);
    return q.map((value) => value / length);
  }

  // --- solids -------------------------------------------------------------------

  const GOLDEN = (1 + Math.sqrt(5)) / 2;
  const SIGNS = [-1, 1];

  function vertexList(kind, sides, length) {
    if (kind === "tetra") return [[1, 1, 1], [1, -1, -1], [-1, 1, -1], [-1, -1, 1]];
    if (kind === "cube") return SIGNS.flatMap((x) => SIGNS.flatMap((y) => SIGNS.map((z) => [x, y, z])));
    if (kind === "octa") return SIGNS.flatMap((s) => [[s, 0, 0], [0, s, 0], [0, 0, s]]);
    const pairs = (a, b) => SIGNS.flatMap((s) => SIGNS.flatMap((t) => [[0, s * a, t * b], [s * a, t * b, 0], [t * b, 0, s * a]]));
    if (kind === "dodeca") return [...vertexList("cube"), ...pairs(1 / GOLDEN, GOLDEN)];
    if (kind === "icosa") return pairs(1, GOLDEN);
    return Array.from({ length: sides }, (_, index) => {
      const angle = (index + 0.5) / sides * TURN;
      return SIGNS.map((y) => [Math.sin(angle), y * length, Math.cos(angle)]);
    }).flat();
  }

  // Every plane through three corners that leaves the rest on one side is a face.
  function findFaces(vertices) {
    const faces = new Map();
    const count = vertices.length;
    for (let a = 0; a < count; a += 1) {
      for (let b = a + 1; b < count; b += 1) {
        for (let c = b + 1; c < count; c += 1) {
          let normal = normalize(cross(subtract(vertices[b], vertices[a]), subtract(vertices[c], vertices[a])));
          let distance = dot(normal, vertices[a]);
          if (distance < 0) [normal, distance] = [scale(normal, -1), -distance];
          const heights = vertices.map((vertex) => dot(normal, vertex) - distance);
          if (distance < 1e-6 || heights.some((height) => height > 1e-6)) continue;
          const corners = heights.flatMap((height, index) => (height > -1e-6 ? [index] : []));
          faces.set(corners.join(), { normal, corners });
        }
      }
    }
    return [...faces.values()];
  }

  // Which way is up on a face: a corner when it has an odd number of them, the
  // middle of an edge otherwise, and of those the one that already points up most.
  // A lid has none, so its text stands upright once the net is open.
  function uprightDirection(points, center, normal) {
    const spots = points.length % 2 ? points : points.map((point, index) => mean([point, points[(index + 1) % points.length]]));
    const directions = spots.map((spot) => normalize(subtract(spot, center)));
    const height = (direction) => direction[1] - direction[2] * Math.sign(normal[1]) * 0.01;
    return directions.reduce((best, direction) => (height(direction) > height(best) + 1e-6 ? direction : best));
  }

  // Corners lie on the unit sphere. Faces are counterclockwise from outside.
  function buildSolid(kind, { sides = 6, length = 1 } = {}) {
    const raw = vertexList(kind, sides, length);
    const radius = Math.hypot(...raw[0]);
    const vertices = raw.map((vertex) => scale(vertex, 1 / radius));
    const faces = findFaces(vertices).map(({ normal, corners }) => {
      const center = mean(corners.map((index) => vertices[index]));
      const first = normalize(subtract(vertices[corners[0]], center));
      const second = cross(normal, first);
      const angle = (index) => Math.atan2(dot(subtract(vertices[index], center), second), dot(subtract(vertices[index], center), first));
      const ordered = [...corners].sort((left, right) => angle(left) - angle(right));
      const points = ordered.map((index) => vertices[index]);
      const up = uprightDirection(points, center, normal);
      const right = cross(up, normal);
      return {
        normal, center, corners: ordered, points, up, right,
        // Face coordinates: x to the right, y up, from the middle of the face.
        flat: points.map((point) => [dot(subtract(point, center), right), dot(subtract(point, center), up)]),
        inner: Math.min(...points.map((point, index) => Math.hypot(...subtract(mean([point, points[(index + 1) % points.length]]), center)))),
        outer: Math.max(...points.map((point) => Math.hypot(...subtract(point, center)))),
        pose: facing(right, up, normal),
      };
    });
    // Reads like a page: from the top down, and round from the front within a row.
    faces.sort((left, right) => (Math.abs(right.normal[1] - left.normal[1]) > 0.01 ? right.normal[1] - left.normal[1]
      : (Math.atan2(left.normal[0], left.normal[2]) + TURN) % TURN - (Math.atan2(right.normal[0], right.normal[2]) + TURN) % TURN));
    faces.forEach((face, index) => {
      face.neighbours = faces.flatMap((other, otherIndex) => {
        const shared = face.corners.filter((corner) => other.corners.includes(corner));
        return otherIndex !== index && shared.length === 2 ? [{ face: otherIndex, edge: shared }] : [];
      });
    });
    return { kind, vertices, faces, banded: kind === "cube" || kind === "prism" };
  }

  // The tree of hinges: which face hangs on which. Spreading from the root keeps
  // the net round; a box or prism reads better as a strip with two lids.
  function netTree(solid, root) {
    const { faces, banded } = solid;
    const parents = new Map([[root, null]]);
    const upright = (index) => Math.abs(faces[index].normal[1]) < 0.5;
    const queue = [root];
    const visit = (allowed) => {
      for (let head = 0; head < queue.length; head += 1) {
        faces[queue[head]].neighbours.forEach(({ face, edge }) => {
          if (parents.has(face) || !allowed(face)) return;
          parents.set(face, { face: queue[head], edge });
          queue.push(face);
        });
      }
    };
    if (banded && upright(root)) {
      visit(upright);
      queue.splice(1);
    }
    visit(() => true);
    const depth = (index) => (parents.get(index) ? depth(parents.get(index).face) + 1 : 0);
    const depths = faces.map((_, index) => depth(index));
    return { root, parents, depths, deepest: Math.max(...depths), order: faces.map((_, index) => index).sort((a, b) => depths[a] - depths[b]) };
  }

  // Where every face is when it has been opened by `opened(face)` from 0 to 1.
  // Each place is a rotation and a shift that apply to the solid's own points.
  function unfold(solid, tree, opened) {
    const places = [];
    tree.order.forEach((index) => {
      const hinge = tree.parents.get(index);
      if (!hinge) {
        places[index] = { turn: IDENTITY, shift: [0, 0, 0] };
        return;
      }
      const parent = places[hinge.face];
      const [from, to] = [solid.faces[index].normal, solid.faces[hinge.face].normal];
      const swing = axisAngle(cross(from, to), Math.acos(Math.max(-1, Math.min(1, dot(from, to)))) * opened(index));
      const pivot = solid.vertices[hinge.edge[0]];
      const local = subtract(pivot, rotate(swing, pivot));
      places[index] = { turn: multiply(parent.turn, swing), shift: add(rotate(parent.turn, local), parent.shift) };
    });
    return places;
  }

  const place = ({ turn, shift }, point) => add(rotate(turn, point), shift);

  // The opened net as flat polygons with y pointing down, for an SVG.
  function netLayout(solid, root) {
    const tree = netTree(solid, root);
    const { pose } = solid.faces[root];
    return unfold(solid, tree, () => 1).map((spot, index) => {
      const flat = (point) => {
        const [x, y] = rotate(pose, place(spot, point));
        return [x, -y];
      };
      const { points, center, up, inner } = solid.faces[index];
      const middle = flat(center);
      const top = flat(add(center, up));
      return { points: points.map(flat), middle, inner, angle: Math.atan2(top[0] - middle[0], middle[1] - top[1]) * 180 / Math.PI };
    });
  }

  // --- faces as pictures --------------------------------------------------------

  // Draws every face into its own cell of one texture. `draw(context, index, size)`
  // works in a cell of `size` pixels with the origin in the middle and y down.
  function drawAtlas(canvas, count, size, draw) {
    const columns = Math.ceil(Math.sqrt(count));
    const cell = Math.floor(size / columns);
    canvas.width = size;
    canvas.height = size;
    const context = canvas.getContext("2d");
    for (let index = 0; index < count; index += 1) {
      context.save();
      context.beginPath();
      context.rect(index % columns * cell, Math.floor(index / columns) * cell, cell, cell);
      context.clip();
      context.translate((index % columns + 0.5) * cell, (Math.floor(index / columns) + 0.5) * cell);
      draw(context, index, cell);
      context.restore();
    }
    // Face coordinates from -1 to 1 fill most of the cell; the rest is a margin
    // that keeps the neighbours out of the smoothing.
    return (index, x, y) => [
      ((index % columns + 0.5) + x * 0.46) * cell / size,
      ((Math.floor(index / columns) + 0.5) - y * 0.46) * cell / size,
    ];
  }

  // Shrinks the text until it fits the box, then writes it in the middle.
  function drawText(context, text, { family, size, width, color }) {
    if (!text) return;
    context.font = `800 100px ${family}`;
    const fitted = Math.min(size, width / Math.max(1, context.measureText(text).width) * 100);
    context.font = `800 ${fitted}px ${family}`;
    context.fillStyle = color;
    context.textAlign = "center";
    context.textBaseline = "alphabetic";
    const { actualBoundingBoxAscent: ascent, actualBoundingBoxDescent: descent } = context.measureText(text);
    context.fillText(text, 0, (ascent - descent) / 2);
  }

  function readableOn(hex) {
    const { r, g, b } = MotionPattern.hexToRgb(hex);
    return r * 0.299 + g * 0.587 + b * 0.114 > 150 ? "#172128" : "#ffffff";
  }

  // --- renderer -------------------------------------------------------------------

  const VERTEX_SHADER = `#version 300 es
    in vec3 position; in vec3 normal; in vec2 uv;
    uniform vec2 lens; uniform float distance; uniform vec2 range;
    out vec3 vNormal; out vec2 vUv;
    void main() {
      vNormal = normal; vUv = uv;
      float depth = distance - position.z;
      float span = range.y - range.x;
      gl_Position = vec4(position.xy * lens, (depth * (range.x + range.y) - 2.0 * range.x * range.y) / span, depth);
    }`;
  const FRAGMENT_SHADER = `#version 300 es
    precision highp float;
    in vec3 vNormal; in vec2 vUv;
    uniform sampler2D picture; uniform float shade;
    out vec4 color;
    void main() {
      vec3 light = normalize(vec3(-0.4, 0.6, 0.85));
      vec3 facing = normalize(gl_FrontFacing ? vNormal : -vNormal);
      vec3 base = gl_FrontFacing ? texture(picture, vUv).rgb : vec3(0.62);
      float lit = max(0.0, dot(facing, light)) / light.z;
      color = vec4(base * mix(1.0, 0.25 + 0.75 * lit, shade), 1.0);
      color.rgb = min(color.rgb, vec3(1.0));
    }`;

  function createRenderer() {
    const canvas = document.createElement("canvas");
    const gl = canvas.getContext("webgl2", { alpha: true, antialias: true, depth: true });
    if (!gl) return null;
    let resources = null;
    let textures = new WeakMap();

    function prepare() {
      if (resources) return resources;
      const program = gl.createProgram();
      [[gl.VERTEX_SHADER, VERTEX_SHADER], [gl.FRAGMENT_SHADER, FRAGMENT_SHADER]].forEach(([type, source]) => {
        const shader = gl.createShader(type);
        gl.shaderSource(shader, source);
        gl.compileShader(shader);
        gl.attachShader(program, shader);
      });
      gl.linkProgram(program);
      if (!gl.getProgramParameter(program, gl.LINK_STATUS) && !gl.isContextLost()) throw new Error(gl.getProgramInfoLog(program));
      const buffer = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      [["position", 3, 0], ["normal", 3, 12], ["uv", 2, 24]].forEach(([name, size, offset]) => {
        const location = gl.getAttribLocation(program, name);
        gl.enableVertexAttribArray(location);
        gl.vertexAttribPointer(location, size, gl.FLOAT, false, 32, offset);
      });
      const uniforms = Object.fromEntries(["lens", "distance", "range", "shade"].map((name) => [name, gl.getUniformLocation(program, name)]));
      const smooth = gl.getExtension("EXT_texture_filter_anisotropic");
      resources = { program, uniforms, smooth };
      return resources;
    }

    // `picture` is { canvas, version }; it is sent again only when redrawn.
    function bindPicture(picture) {
      let entry = textures.get(picture);
      if (!entry) {
        entry = { texture: gl.createTexture(), version: null };
        textures.set(picture, entry);
      }
      gl.bindTexture(gl.TEXTURE_2D, entry.texture);
      if (entry.version === picture.version) return;
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, picture.canvas);
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      if (resources.smooth) gl.texParameterf(gl.TEXTURE_2D, resources.smooth.TEXTURE_MAX_ANISOTROPY_EXT, 8);
      entry.version = picture.version;
    }

    // Everything is placed in view space already: x right, y up, z to the viewer,
    // where 1 is half the shorter side of the frame. `solids` are { picture,
    // polygons: [{ points, normal, uv }] }.
    function render({ width, height, fieldOfView, shade, solids }) {
      if (canvas.width !== width || canvas.height !== height) [canvas.width, canvas.height] = [width, height];
      const { program, uniforms } = prepare();
      gl.viewport(0, 0, width, height);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.enable(gl.DEPTH_TEST);
      gl.useProgram(program);
      const distance = 1 / Math.tan(fieldOfView * Math.PI / 360);
      const shorter = Math.min(width, height);
      gl.uniform2f(uniforms.lens, distance * shorter / width, distance * shorter / height);
      gl.uniform1f(uniforms.distance, distance);
      gl.uniform2f(uniforms.range, Math.max(0.05, distance - 3), distance + 3);
      gl.uniform1f(uniforms.shade, shade);
      solids.forEach(({ picture, polygons }) => {
        const data = [];
        polygons.forEach(({ points, normal, uv }) => {
          for (let index = 1; index + 1 < points.length; index += 1) {
            [0, index, index + 1].forEach((corner) => data.push(...points[corner], ...normal, ...uv[corner]));
          }
        });
        bindPicture(picture);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(data), gl.DYNAMIC_DRAW);
        gl.drawArrays(gl.TRIANGLES, 0, data.length / 8);
      });
      return canvas;
    }

    function onRestored(callback) {
      canvas.addEventListener("webglcontextlost", (event) => event.preventDefault());
      canvas.addEventListener("webglcontextrestored", () => {
        resources = null;
        textures = new WeakMap();
        callback();
      });
    }

    return { render, onRestored };
  }

  // --- the net as a picker ----------------------------------------------------------

  // `faces` are the polygons of netLayout with a colour, a text and a label each.
  function renderNet(svg, faces, selected, onSelect) {
    const focused = [...svg.children].indexOf(document.activeElement);
    const all = faces.flatMap((face) => face.points);
    const [xs, ys] = [all.map((point) => point[0]), all.map((point) => point[1])];
    const [left, top] = [Math.min(...xs), Math.min(...ys)];
    const [width, height] = [Math.max(...xs) - left, Math.max(...ys) - top];
    const margin = Math.max(width, height) * 0.03;
    svg.setAttribute("viewBox", `${left - margin} ${top - margin} ${width + margin * 2} ${height + margin * 2}`);
    const create = (name, attributes) => {
      const node = document.createElementNS("http://www.w3.org/2000/svg", name);
      Object.entries(attributes).forEach(([key, value]) => node.setAttribute(key, value));
      return node;
    };
    svg.replaceChildren(...faces.map((face, index) => {
      const chosen = index === selected;
      const group = create("g", { role: "button", tabindex: "0", "aria-pressed": String(chosen), "aria-label": face.label });
      group.append(create("polygon", { points: face.points.map((point) => point.join(",")).join(" "), fill: face.color }));
      if (face.text) {
        const size = face.inner * Math.min(1.1, 1.65 / [...face.text].length);
        const text = create("text", {
          transform: `translate(${face.middle.join(" ")}) rotate(${face.angle})`, y: size * 0.36,
          "font-size": size, "text-anchor": "middle", fill: face.textColor,
        });
        text.textContent = face.text;
        group.append(text);
      }
      group.addEventListener("click", () => onSelect(index));
      group.addEventListener("keydown", (event) => {
        if (event.key !== "Enter" && event.key !== " ") return;
        event.preventDefault();
        onSelect(index);
      });
      return group;
    }));
    // On top of every face, so no neighbour covers part of it.
    if (faces[selected]) svg.append(create("polygon", { points: faces[selected].points.map((point) => point.join(",")).join(" "), class: "net-outline" }));
    if (focused >= 0) svg.children[focused]?.focus({ preventScroll: true });
  }

  return Object.freeze({
    IDENTITY, add, scale, rotate, multiply, slerp, axisAngle, place,
    buildSolid, netTree, unfold, netLayout, drawAtlas, drawText, readableOn, createRenderer, renderNet,
  });
})();
