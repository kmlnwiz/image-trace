"use strict";

// Turns text into an extruded solid and draws it with a depth buffer. The tool
// page only decides the camera; everything about geometry and WebGL is here.
// The result lives on an offscreen canvas that the caller copies onto its own
// 2D canvas, so export and the pop-out preview need no special handling.
const SolidGlyph = (() => {
  const EM = 640;
  const PADDING = 96;
  const INSIDE = 128;
  const SIMPLIFY_TOLERANCE = 0.35;
  const MIN_CONTOUR_AREA = 14;
  // Neighbouring walls that turn less than this are shaded as one curve.
  const CREASE_COSINE = Math.cos(32 * Math.PI / 180);

  const TOP = 0;
  const RIGHT = 1;
  const BOTTOM = 2;
  const LEFT = 3;
  // Marching squares, corner bits: top-left 8, top-right 4, bottom-right 2,
  // bottom-left 1. Every segment runs with the ink on its left-hand side.
  const CELL_SEGMENTS = [
    [], [[BOTTOM, LEFT]], [[RIGHT, BOTTOM]], [[RIGHT, LEFT]],
    [[TOP, RIGHT]], [[TOP, RIGHT], [BOTTOM, LEFT]], [[TOP, BOTTOM]], [[TOP, LEFT]],
    [[LEFT, TOP]], [[BOTTOM, TOP]], [[LEFT, TOP], [RIGHT, BOTTOM]], [[RIGHT, TOP]],
    [[LEFT, RIGHT]], [[BOTTOM, RIGHT]], [[LEFT, BOTTOM]], [],
  ];

  function rasterize({ characters, fontFamily, vertical, gap, bold }) {
    const canvas = document.createElement("canvas");
    const advance = EM * (1 + gap);
    const span = Math.ceil(EM + advance * Math.max(0, characters.length - 1));
    canvas.width = (vertical ? EM : span) + PADDING * 2;
    canvas.height = (vertical ? span : EM) + PADDING * 2;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    context.font = `800 ${EM}px ${fontFamily}`;
    context.textAlign = "center";
    context.textBaseline = "alphabetic";
    context.lineJoin = "round";
    context.lineWidth = EM * bold;
    characters.forEach((character, index) => {
      const x = PADDING + EM / 2 + (vertical ? 0 : index * advance);
      const y = PADDING + EM * 0.88 + (vertical ? index * advance : 0);
      context.fillText(character, x, y);
      if (bold > 0) context.strokeText(character, x, y);
    });
    return context.getImageData(0, 0, canvas.width, canvas.height);
  }

  function traceContours({ data, width, height }) {
    const alpha = (x, y) => data[(y * width + x) * 4 + 3];
    // A crossing is named after the grid edge it sits on, so two cells sharing
    // the edge agree on the name and the segments chain up by lookup alone.
    const edgeId = (x, y, side) => {
      if (side === TOP) return (y * width + x) * 2;
      if (side === BOTTOM) return ((y + 1) * width + x) * 2;
      if (side === LEFT) return (y * width + x) * 2 + 1;
      return (y * width + x + 1) * 2 + 1;
    };
    const next = new Map();
    for (let y = 0; y < height - 1; y += 1) {
      for (let x = 0; x < width - 1; x += 1) {
        const code = (alpha(x, y) >= INSIDE ? 8 : 0) | (alpha(x + 1, y) >= INSIDE ? 4 : 0)
          | (alpha(x + 1, y + 1) >= INSIDE ? 2 : 0) | (alpha(x, y + 1) >= INSIDE ? 1 : 0);
        for (const [from, to] of CELL_SEGMENTS[code]) next.set(edgeId(x, y, from), edgeId(x, y, to));
      }
    }
    // Interpolating the coverage places the outline between pixels, which is
    // what keeps diagonal walls from turning into staircases.
    const pointOf = (id) => {
      const cell = id >> 1;
      const x = cell % width;
      const y = Math.floor(cell / width);
      const down = id & 1;
      const first = alpha(x, y);
      const second = down ? alpha(x, y + 1) : alpha(x + 1, y);
      const amount = (INSIDE - 0.5 - first) / (second - first);
      return down ? { x, y: y + amount } : { x: x + amount, y };
    };
    const contours = [];
    while (next.size) {
      const start = next.keys().next().value;
      const contour = [];
      let current = start;
      while (next.has(current)) {
        contour.push(pointOf(current));
        const following = next.get(current);
        next.delete(current);
        current = following;
      }
      if (contour.length > 3 && Math.abs(signedArea(contour)) >= MIN_CONTOUR_AREA) contours.push(contour);
    }
    return contours;
  }

  function signedArea(points) {
    return points.reduce((sum, point, index) => {
      const following = points[(index + 1) % points.length];
      return sum + point.x * following.y - following.x * point.y;
    }, 0) / 2;
  }

  function simplifyChain(points) {
    const keep = new Uint8Array(points.length);
    keep[0] = 1;
    keep[points.length - 1] = 1;
    const ranges = [[0, points.length - 1]];
    while (ranges.length) {
      const [first, last] = ranges.pop();
      const start = points[first];
      const dx = points[last].x - start.x;
      const dy = points[last].y - start.y;
      const length = Math.hypot(dx, dy) || 1;
      let furthest = -1;
      let distance = SIMPLIFY_TOLERANCE;
      for (let index = first + 1; index < last; index += 1) {
        const offset = Math.abs((points[index].x - start.x) * dy - (points[index].y - start.y) * dx) / length;
        if (offset > distance) {
          distance = offset;
          furthest = index;
        }
      }
      if (furthest < 0) continue;
      keep[furthest] = 1;
      ranges.push([first, furthest], [furthest, last]);
    }
    return points.filter((_, index) => keep[index]);
  }

  function furthestFrom(points, origin) {
    let result = 0;
    let best = -1;
    points.forEach((point, index) => {
      const distance = (point.x - origin.x) ** 2 + (point.y - origin.y) ** 2;
      if (distance > best) {
        best = distance;
        result = index;
      }
    });
    return result;
  }

  function simplifyContour(points) {
    // Starting from an extreme point keeps the arbitrary trace start, which
    // often sits mid-edge, from surviving as a false corner.
    const origin = furthestFrom(points, points[0]);
    const ring = [...points.slice(origin), ...points.slice(0, origin)];
    const split = furthestFrom(ring, ring[0]);
    const first = simplifyChain(ring.slice(0, split + 1));
    const second = simplifyChain([...ring.slice(split), ring[0]]);
    return [...first, ...second.slice(1, -1)];
  }

  // Vertices are (x, y, z, nx, ny, nz) in units of one character, centred on
  // the ink, with y up and z from -0.5 to 0.5; the renderer scales z.
  function buildMesh(options) {
    const contours = traceContours(rasterize(options)).map(simplifyContour).filter((contour) => contour.length >= 3);
    if (!contours.length) return null;
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    contours.flat().forEach(({ x, y }) => {
      minX = Math.min(minX, x);
      maxX = Math.max(maxX, x);
      minY = Math.min(minY, y);
      maxY = Math.max(maxY, y);
    });
    const centerX = (minX + maxX) / 2;
    const centerY = (minY + maxY) / 2;
    const rings = contours.map((contour) => contour.map(({ x, y }) => ({ x: (x - centerX) / EM, y: (centerY - y) / EM })));
    const vertices = [];
    const push = (point, z, normal, normalZ = 0) => vertices.push(point.x, point.y, z, normal.x, normal.y, normalZ);

    rings.forEach((ring) => {
      const count = ring.length;
      const normals = ring.map((point, index) => {
        const following = ring[(index + 1) % count];
        const dx = following.x - point.x;
        const dy = following.y - point.y;
        const length = Math.hypot(dx, dy) || 1;
        return { x: dy / length, y: -dx / length };
      });
      const cornerNormal = (own, other) => {
        if (own.x * other.x + own.y * other.y < CREASE_COSINE) return own;
        const length = Math.hypot(own.x + other.x, own.y + other.y);
        return { x: (own.x + other.x) / length, y: (own.y + other.y) / length };
      };
      ring.forEach((point, index) => {
        const following = ring[(index + 1) % count];
        const own = normals[index];
        const from = cornerNormal(own, normals[(index + count - 1) % count]);
        const to = cornerNormal(own, normals[(index + 1) % count]);
        push(point, -0.5, from);
        push(following, -0.5, to);
        push(following, 0.5, to);
        push(point, -0.5, from);
        push(following, 0.5, to);
        push(point, 0.5, from);
      });
    });
    const wallCount = vertices.length / 6;

    const flat = { x: 0, y: 0 };
    const caps = [0.5, -0.5].map((z) => {
      const fanStart = vertices.length / 6;
      rings.forEach((ring) => {
        for (let index = 1; index < ring.length - 1; index += 1) {
          push(ring[0], z, flat, z * 2);
          push(ring[index], z, flat, z * 2);
          push(ring[index + 1], z, flat, z * 2);
        }
      });
      const quadStart = vertices.length / 6;
      const right = (maxX - minX) / 2 / EM + 0.01;
      const top = (maxY - minY) / 2 / EM + 0.01;
      [[-right, -top], [right, -top], [right, top], [-right, -top], [right, top], [-right, top]]
        .forEach(([x, y]) => push({ x, y }, z, flat, z * 2));
      return { fanStart, fanCount: quadStart - fanStart, quadStart };
    });

    const radius = Math.sqrt(rings.flat().reduce((largest, { x, y }) => Math.max(largest, x * x + y * y), 0));
    return { data: new Float32Array(vertices), wallCount, caps, radius };
  }

  const SHADOW_MAP_SIZE = 2048;
  // How far the light stands above the ground, as the height of a unit vector.
  const LIGHT_HEIGHT = 0.7;

  const VERTEX_SHADER = `
    attribute vec3 aPosition;
    attribute vec3 aNormal;
    uniform mat3 uPlacement;
    uniform mat3 uView;
    uniform mat3 uLight;
    uniform float uDepth;
    uniform float uDistance;
    uniform float uRadius;
    uniform vec2 uFocal;
    uniform bool uCasting;
    varying vec3 vNormal;
    varying vec3 vShadow;
    varying float vHeight;
    varying float vFar;
    void main() {
      vec3 world = uPlacement * vec3(aPosition.xy, aPosition.z * uDepth);
      vNormal = uPlacement * aNormal;
      // Looking the shadow up slightly off the surface stops walls from
      // shading themselves.
      vec3 lit = uLight * (uCasting ? world : world + vNormal * uRadius * 0.012) / (uRadius * 1.1);
      vShadow = vec3(lit.xy * 0.5 + 0.5, 0.5 - 0.5 * lit.z);
      vHeight = aPosition.z + 0.5;
      vec3 view = uView * world;
      vFar = 0.5 - 0.5 * view.z / uRadius;
      if (uCasting) {
        gl_Position = vec4(lit.xy, -lit.z, 1.0);
      } else {
        float away = uDistance - view.z;
        float near = uDistance - uRadius;
        float far = uDistance + uRadius;
        gl_Position = vec4(view.xy * uFocal, (away * (far + near) - 2.0 * far * near) / (far - near), away);
      }
    }`;

  // Faces keep the exact chosen colour. Walls darken where the light is blocked
  // or turned away, toward their base, and with distance, so overlapping
  // strokes separate even when the camera is level and only walls are visible.
  const FRAGMENT_SHADER = `
    precision highp float;
    uniform vec3 uColor;
    uniform float uShade;
    uniform float uShadow;
    uniform float uBlur;
    uniform vec3 uLightDirection;
    uniform sampler2D uShadowMap;
    uniform int uMode;
    varying vec3 vNormal;
    varying vec3 vShadow;
    varying float vHeight;
    varying float vFar;
    vec4 pack(float value) {
      vec4 parts = fract(value * vec4(1.0, 255.0, 65025.0, 16581375.0));
      return parts - vec4(parts.yzw / 255.0, 0.0);
    }
    float blocked(vec2 at, float depth) {
      if (at.x < 0.0 || at.x > 1.0 || at.y < 0.0 || at.y > 1.0) return 0.0;
      float nearest = dot(texture2D(uShadowMap, at), vec4(1.0, 1.0 / 255.0, 1.0 / 65025.0, 1.0 / 16581375.0));
      return nearest < min(depth, 0.99) - 0.002 ? 1.0 : 0.0;
    }
    float shadowAmount() {
      float sum = 0.0;
      for (int y = -3; y <= 3; y += 1) {
        for (int x = -3; x <= 3; x += 1) sum += blocked(vShadow.xy + vec2(float(x), float(y)) * uBlur / 3.0, vShadow.z);
      }
      return sum / 49.0;
    }
    void main() {
      if (uMode == 0) {
        gl_FragColor = pack(vShadow.z);
      } else if (uMode == 1) {
        float facing = dot(normalize(vNormal), uLightDirection);
        float direct = clamp(facing / 0.7, 0.0, 1.0) * (1.0 - shadowAmount() * uShadow);
        float dark = 1.0 - 0.6 * direct - 0.4 * (0.5 + 0.5 * facing) + 0.15 * (1.0 - vHeight) + 0.2 * vFar;
        gl_FragColor = vec4(uColor * (1.0 - uShade * clamp(dark, 0.0, 1.0)), 1.0);
      } else {
        gl_FragColor = vec4(uColor, 1.0);
      }
    }`;

  const CASTING = 0;
  const WALL = 1;
  const FACE = 2;

  function createRenderer() {
    const canvas = document.createElement("canvas");
    const gl = canvas.getContext("webgl", { alpha: true, antialias: true, depth: true, stencil: true });
    if (!gl) return null;
    let resources = null;
    let mesh = null;
    let uploaded = null;

    function compile(type, source) {
      const shader = gl.createShader(type);
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      return shader;
    }

    function createShadowTarget() {
      const texture = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, SHADOW_MAP_SIZE, SHADOW_MAP_SIZE, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      [[gl.TEXTURE_MIN_FILTER, gl.NEAREST], [gl.TEXTURE_MAG_FILTER, gl.NEAREST],
        [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]
        .forEach(([name, value]) => gl.texParameteri(gl.TEXTURE_2D, name, value));
      const buffer = gl.createRenderbuffer();
      gl.bindRenderbuffer(gl.RENDERBUFFER, buffer);
      gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_STENCIL, SHADOW_MAP_SIZE, SHADOW_MAP_SIZE);
      const framebuffer = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_STENCIL_ATTACHMENT, gl.RENDERBUFFER, buffer);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      return { framebuffer, texture };
    }

    function setup() {
      const program = gl.createProgram();
      gl.attachShader(program, compile(gl.VERTEX_SHADER, VERTEX_SHADER));
      gl.attachShader(program, compile(gl.FRAGMENT_SHADER, FRAGMENT_SHADER));
      gl.linkProgram(program);
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
        console.error(gl.getProgramInfoLog(program));
        return null;
      }
      gl.useProgram(program);
      gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
      [["aPosition", 0], ["aNormal", 12]].forEach(([name, offset]) => {
        const location = gl.getAttribLocation(program, name);
        gl.enableVertexAttribArray(location);
        gl.vertexAttribPointer(location, 3, gl.FLOAT, false, 24, offset);
      });
      const uniforms = {};
      for (let index = 0; index < gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS); index += 1) {
        const { name } = gl.getActiveUniform(program, index);
        uniforms[name] = gl.getUniformLocation(program, name);
      }
      return { uniforms, shadow: createShadowTarget() };
    }

    function drawCap({ fanStart, fanCount, quadStart }) {
      // Even-odd fill in the stencil buffer: each fan triangle flips the pixels
      // it covers, so holes come out empty without triangulating the outline.
      gl.enable(gl.STENCIL_TEST);
      gl.disable(gl.DEPTH_TEST);
      gl.colorMask(false, false, false, false);
      gl.stencilFunc(gl.ALWAYS, 0, 1);
      gl.stencilOp(gl.INVERT, gl.INVERT, gl.INVERT);
      gl.drawArrays(gl.TRIANGLES, fanStart, fanCount);
      gl.enable(gl.DEPTH_TEST);
      gl.colorMask(true, true, true, true);
      gl.stencilFunc(gl.NOTEQUAL, 0, 1);
      gl.stencilOp(gl.ZERO, gl.ZERO, gl.ZERO);
      gl.drawArrays(gl.TRIANGLES, quadStart, 6);
      gl.disable(gl.STENCIL_TEST);
    }

    function clear(red, green, blue, alpha) {
      gl.clearColor(red, green, blue, alpha);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT | gl.STENCIL_BUFFER_BIT);
    }

    // World space is x right, y away from the camera, z up. `placement` turns
    // the glyph into it. The light stays put while the glyph turns, so the
    // shadows the strokes cast on each other move. There is no floor.
    function render(options) {
      const { width, height, placement, elevation, depth, fieldOfView, scale, faceColor, sideColor, shade, shadow, blur, lightAngle } = options;
      if (!mesh || gl.isContextLost()) return null;
      if (!resources) {
        resources = setup();
        uploaded = null;
        if (!resources) return null;
      }
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
      }
      if (uploaded !== mesh) {
        gl.bufferData(gl.ARRAY_BUFFER, mesh.data, gl.STATIC_DRAW);
        uploaded = mesh;
      }
      // The camera backs off until the bounding sphere touches the view cone,
      // so no rotation can push the solid out of frame at a scale of 1.
      const radius = Math.hypot(mesh.radius, depth / 2) * 1.01;
      const half = fieldOfView * Math.PI / 360;
      const focal = scale / Math.tan(half);
      const shortSide = Math.min(width, height);
      const tilt = elevation * Math.PI / 180;
      const { uniforms } = resources;
      const setColor = ({ r, g, b }) => gl.uniform3f(uniforms.uColor, r / 255, g / 255, b / 255);

      const angle = lightAngle * Math.PI / 180;
      const flat = Math.sqrt(1 - LIGHT_HEIGHT ** 2);
      const light = [Math.cos(angle) * flat, Math.sin(angle) * flat, LIGHT_HEIGHT];
      const lightRight = [-Math.sin(angle), Math.cos(angle), 0];
      const lightUp = [-Math.cos(angle) * LIGHT_HEIGHT, -Math.sin(angle) * LIGHT_HEIGHT, flat];
      const lightMatrix = [0, 1, 2].flatMap((axis) => [lightRight[axis], lightUp[axis], light[axis]]);

      gl.uniformMatrix3fv(uniforms.uPlacement, false, placement);
      gl.uniformMatrix3fv(uniforms.uView, false, [1, 0, 0, 0, Math.sin(tilt), -Math.cos(tilt), 0, Math.cos(tilt), Math.sin(tilt)]);
      gl.uniformMatrix3fv(uniforms.uLight, false, lightMatrix);
      gl.uniform3fv(uniforms.uLightDirection, light);
      gl.uniform1f(uniforms.uDepth, depth);
      gl.uniform1f(uniforms.uDistance, radius / Math.sin(half));
      gl.uniform1f(uniforms.uRadius, radius);
      gl.uniform2f(uniforms.uFocal, focal * shortSide / width, focal * shortSide / height);
      gl.uniform1f(uniforms.uShade, shade);
      gl.uniform1f(uniforms.uShadow, shadow);
      gl.uniform1f(uniforms.uBlur, 0.0008 + blur * 0.03);
      gl.enable(gl.DEPTH_TEST);

      gl.bindTexture(gl.TEXTURE_2D, null);
      gl.bindFramebuffer(gl.FRAMEBUFFER, resources.shadow.framebuffer);
      gl.viewport(0, 0, SHADOW_MAP_SIZE, SHADOW_MAP_SIZE);
      gl.uniform1i(uniforms.uCasting, 1);
      gl.uniform1i(uniforms.uMode, CASTING);
      clear(1, 1, 1, 1);
      gl.drawArrays(gl.TRIANGLES, 0, mesh.wallCount);
      mesh.caps.forEach(drawCap);

      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.bindTexture(gl.TEXTURE_2D, resources.shadow.texture);
      gl.viewport(0, 0, width, height);
      gl.uniform1i(uniforms.uCasting, 0);
      clear(0, 0, 0, 0);
      gl.uniform1i(uniforms.uMode, WALL);
      setColor(sideColor);
      gl.drawArrays(gl.TRIANGLES, 0, mesh.wallCount);
      gl.uniform1i(uniforms.uMode, FACE);
      setColor(faceColor);
      mesh.caps.forEach(drawCap);
      return canvas;
    }

    function onRestored(callback) {
      canvas.addEventListener("webglcontextlost", (event) => event.preventDefault());
      canvas.addEventListener("webglcontextrestored", () => {
        resources = null;
        callback();
      });
    }

    return { render, onRestored, setMesh(value) { mesh = value; } };
  }

  return Object.freeze({ buildMesh, createRenderer });
})();
