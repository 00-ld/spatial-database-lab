/** @typedef {{id:number,x:number,y:number,z:number,u:number,v:number,w:number}} FlowPoint */
/** @param {FlowPoint} point */
function magnitude(point) {
  return Math.hypot(point.u, point.v, point.w);
}
/** @param {FlowPoint} point @param {number} angle @param {boolean} isSlice */
export function projectPoint(point, angle, isSlice) {
  const x = (point.x - 458037.93) / 20,
    y = (point.y - 3854594.9) / 20;
  if (isSlice) return { x, y: -y };
  return {
    x: x * Math.cos(angle) - y * Math.sin(angle),
    y:
      -0.28 * (x * Math.sin(angle) + y * Math.cos(angle)) -
      (point.z - 28.5) * 0.245,
  };
}
function color(t) {
  const a = t < 0.5 ? [173, 202, 208] : [65, 183, 172],
    b = t < 0.5 ? [65, 183, 172] : [0, 102, 91];
  return (
    "rgb(" +
    a
      .map((v, i) => Math.round(v + (b[i] - v) * (t < 0.5 ? t * 2 : t * 2 - 1)))
      .join(",") +
    ")"
  );
}
export function summarizeFlow(points) {
  let peak = 0, sum = 0, moving = 0;
  for (const point of points) {
    const value = magnitude(point);
    peak = Math.max(value, peak);
    sum += value;
    if (value > 0) moving++;
  }
  return { peak, moving, mean: points.length ? sum / points.length : 0 };
}

const heights = [13, 20, 30, 44];

export function validateFrame(result, frame, height = 0) {
  const levels = height ? [height] : heights;
  const size = levels.length * 182;
  const points = result?.points;
  if (
    !Number.isInteger(frame) || frame < 0 || frame > 9 ||
    (height !== 0 && !heights.includes(height)) ||
    result?.frame !== frame || !Array.isArray(points) ||
    points.length !== size ||
    !points.every((p) => Number.isInteger(p?.id) &&
      levels.includes(p.z) && [p.x, p.y, p.u, p.v, p.w].every(Number.isFinite)) ||
    new Set(points.map((p) => p.id)).size !== size ||
    new Set(points.map((p) => [p.x, p.y, p.z].join(","))).size !== size ||
    !levels.every((z) => points.filter((p) => p.z === z).length === 182)
  ) throw new Error("采样点数据不完整");
  return points;
}

// Reuse only the displayed response. A new frame or an absent level needs an
// authenticated read. Full frames already contain all four horizontal slices.
export async function readFlowFrame(origin, loadFrame, frame, height, current) {
  if (current?.frame === frame && (!current.height || current.height === height))
    return current;
  const url = new URL("/api/flow", origin);
  url.searchParams.set("frame", String(frame));
  if (height) url.searchParams.set("height", String(height));
  const data = await loadFrame(url);
  return { frame, height, points: validateFrame(data, frame, height) };
}

export async function mountField(host, origin, loadFrame) {
  const response = await fetch(new URL("./field.html", import.meta.url), {
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) throw new Error("流场视图加载失败");
  const page = new DOMParser().parseFromString(await response.text(), "text/html");
  const main = page.querySelector("main");
  if (!main) throw new Error("流场视图不可用");
  const style = document.createElement("link");
  style.rel = "stylesheet";
  style.href = new URL("./style.css", import.meta.url).href;
  const root = host.shadowRoot ?? host.attachShadow({ mode: "open" });
  root.replaceChildren(style, document.importNode(main, true));
  return mountFlow(root, origin, loadFrame);
}

/** @param {Document|ShadowRoot} root @param {string} origin */
export function mountFlow(root, origin, loadFrame) {
  const el = (id) => root.getElementById(id);
  const slider = el("frame"),
    grid = el("grid"),
    prev = el("prevFrame"),
    next = el("nextFrame");
  if (
    !(
      slider instanceof HTMLInputElement &&
      grid instanceof HTMLCanvasElement &&
      prev instanceof HTMLButtonElement &&
      next instanceof HTMLButtonElement
    )
  )
    throw new Error("缺少流场控件");
  const pen = grid.getContext("2d");
  if (!pen) throw new Error("画布不可用");
  let current, seekTimer;
  const initialAngle = -0.52;
  let angle = initialAngle,
    height = 0,
    requestedHeight = 0,
    selectedId = 0,
    version = 0;
  /** @type {FlowPoint[]} */
  let points = [];
  /** @type {{x:number,y:number,point:FlowPoint}[]} */
  let cells = [];
  const visible = () => points.filter((p) => !height || p.z === height);
  const draw = () => {
    const width = grid.clientWidth,
      h = grid.clientHeight;
    if (!width || !h || !points.length) return;
    const scale = Math.min(devicePixelRatio, 2);
    grid.width = Math.round(width * scale);
    grid.height = Math.round(h * scale);
    pen.setTransform(scale, 0, 0, scale, 0, 0);
    const unit = Math.min(
      width / (height ? 15 : width < 480 ? 27 : 23),
      h / (height ? 15 : 14.5),
    );
    const project = (p) => {
      const q = projectPoint(p, angle, !!height);
      return {
        x: width / 2 + (!height && width < 480 ? 9 : 0) + q.x * unit,
        y: h / 2 + q.y * unit,
      };
    };
    const active = visible();
    let selected = active.find((p) => p.id === selectedId);
    if (!selected) {
      selected = active.reduce((a, b) => (magnitude(a) >= magnitude(b) ? a : b));
      selectedId = selected.id;
    }
    const { peak, moving, mean } = summarizeFlow(active);
    el("visible").textContent = active.length + " 个采样点";
    el("moving").textContent = moving + " / " + active.length;
    el("mean").textContent = mean.toFixed(4);
    cells = [];
    for (const z of heights) {
      if (height && height !== z) continue;
      const layer = active.filter((p) => p.z === z);
      const toScreen = (x, y) =>
        project({ x: 458037.93 + x * 20, y: 3854594.9 + y * 20, z });
      const corners = [
        toScreen(-6.5, -7),
        toScreen(6.5, -7),
        toScreen(6.5, 7),
        toScreen(-6.5, 7),
      ];
      pen.beginPath();
      for (const c of corners) pen.lineTo(c.x, c.y);
      pen.closePath();
      pen.fillStyle = "rgba(215,237,234,0.52)";
      pen.fill();
      pen.strokeStyle = "#92bfba";
      pen.lineWidth = 1;
      pen.stroke();
      if (!height) {
        const edge = corners.reduce((a, b) => (a.x < b.x ? a : b));
        pen.font = "600 12px sans-serif";
        pen.fillStyle = "#3c605c";
        pen.textAlign = "right";
        pen.fillText(z + " m", edge.x - 6, edge.y + 4);
      }
      for (const point of layer) {
        const { x, y } = project(point);
        cells.push({ x, y, point });
        const speed = magnitude(point);
        pen.fillStyle = color(peak ? speed / peak : 0);
        pen.beginPath();
        pen.arc(x, y, unit * (height ? 0.34 : 0.135), 0, Math.PI * 2);
        pen.fill();
        const planar = Math.hypot(point.u, point.v);
        if (height && planar > 0) {
          pen.save();
          pen.translate(x, y);
          pen.rotate(Math.atan2(-point.v, point.u));
          pen.scale(unit, unit);
          pen.beginPath();
          pen.moveTo(-0.2, 0);
          pen.lineTo(0.19, 0);
          pen.moveTo(0.04, -0.13);
          pen.lineTo(0.19, 0);
          pen.lineTo(0.04, 0.13);
          pen.strokeStyle = "#fff";
          pen.lineWidth = 0.055;
          pen.stroke();
          pen.restore();
        }
      }
    }
    const pos = project(selected);
    pen.beginPath();
    pen.arc(pos.x, pos.y, unit * (height ? 0.43 : 0.25), 0, Math.PI * 2);
    pen.lineWidth = 5;
    pen.strokeStyle = "white";
    pen.stroke();
    pen.lineWidth = 2.8;
    pen.strokeStyle = "#e07b22";
    pen.stroke();
    el("peak").textContent = peak.toFixed(3);
    el("point").textContent = "#" + selected.id;
    for (const k of ["x", "y", "z"])
      el(k).textContent = selected[k].toFixed(k === "z" ? 0 : 2) + " m";
    for (const k of ["u", "v", "w"]) el(k).textContent = selected[k].toFixed(4);
    el("speed").textContent = magnitude(selected).toFixed(4);
    el("hint").textContent = height
      ? "北向上，箭头表示水平方向"
      : "拖动旋转 · 高度方向放大显示";
    for (const btn of el("levels").querySelectorAll("button"))
      btn.setAttribute("aria-pressed", String(Number(btn.value) === height));
  };
  for (const z of [0, ...heights]) {
    const button = document.createElement("button");
    button.textContent = z ? z + " m" : "三维";
    button.value = String(z);
    button.onclick = () => {
      requestedHeight = z;
      void render();
    };
    el("levels").append(button);
  }
  el("reset").onclick = () => {
    requestedHeight = 0;
    angle = initialAngle;
    selectedId = 0;
    void render();
  };
  el("maxPoint").onclick = () => {
    if (!points.length) return;
    selectedId = visible().reduce((a, b) =>
      magnitude(a) >= magnitude(b) ? a : b,
    ).id;
    draw();
  };
  let drag;
  grid.onpointerdown = (e) => {
    grid.setPointerCapture(e.pointerId);
    drag = { x: e.clientX, angle };
  };
  grid.onpointermove = (e) => {
    if (!drag || height) return;
    angle = drag.angle + (e.clientX - drag.x) * 0.012;
    draw();
  };
  grid.onpointercancel = () => {
    drag = undefined;
  };
  grid.onpointerup = (e) => {
    if (drag && Math.abs(e.clientX - drag.x) < 5 && cells.length) {
      const distance = (c) => Math.hypot(e.offsetX - c.x, e.offsetY - c.y);
      const nearest = cells.reduce((a, b) =>
        distance(a) < distance(b) ? a : b,
      );
      if (distance(nearest) < 20) {
        selectedId = nearest.point.id;
        draw();
      }
    }
    drag = undefined;
  };
  grid.onkeydown = (e) => {
    if (!e.key.startsWith("Arrow") || !cells.length) return;
    e.preventDefault();
    if (!height && ["ArrowLeft", "ArrowRight"].includes(e.key))
      angle += e.key === "ArrowLeft" ? -0.15 : 0.15;
    else {
      const i = cells.findIndex((c) => c.point.id === selectedId);
      selectedId =
        cells[
          (i +
            cells.length +
            (["ArrowDown", "ArrowRight"].includes(e.key) ? 1 : -1)) %
            cells.length
        ].point.id;
    }
    draw();
  };
  new ResizeObserver(draw).observe(grid);
  const render = async () => {
    clearTimeout(seekTimer);
    const ticket = ++version;
    const frame = Number(slider.value);
    prev.disabled = frame === 0;
    next.disabled = frame === 9;

    el("status").textContent = "正在读取流场…";
    el("content").setAttribute("aria-busy", "true");
    try {
      const result = await readFlowFrame(
        origin, loadFrame, frame, requestedHeight, current,
      );
      if (ticket !== version) return;
      const previous = points.find((p) => p.id === selectedId);
      current = result;
      height = requestedHeight;
      points = result.points;
      // Point IDs differ by elevation. Follow the selected column when the
      // response contains only the new layer, including zero-velocity cells.
      if (height && previous && previous.z !== height) {
        selectedId = points.find((p) =>
          p.z === height && p.x === previous.x && p.y === previous.y,
        )?.id ?? 0;
      }
      el("frameNo").textContent = String(frame).padStart(2, "0");
      el("content").setAttribute("aria-busy", "false");
      el("content").hidden = false;
      el("status").textContent = "";
      draw();
    } catch (error) {
      if (ticket !== version) return;
      el("content").hidden = true;
      const retry = document.createElement("button");
      retry.textContent = "重新连接";
      retry.onclick = render;
      el("status").replaceChildren("暂时无法读取流场数据。", retry);
      console.error("流场读取失败", error);
    }
  };
  slider.oninput = () => {
    // Skip intermediate frames during a drag and invalidate in-flight results.
    ++version;
    clearTimeout(seekTimer);
    seekTimer = setTimeout(render, 75);
  };
  prev.onclick = () => {
    slider.stepDown();
    void render();
  };
  next.onclick = () => {
    slider.stepUp();
    void render();
  };
  return render();
}
