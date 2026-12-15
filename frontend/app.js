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
function renderTimings(target, timings) {
  const max = Math.max(...timings.map((t) => t.median_us));
  target.replaceChildren(
    ...["单层局部", "双层局部", "全部四层"].map((label, i) => {
      const pair = timings.filter((t) => t.scenario === i + 1);
      const [before, after] = ["before", "after"].map(
        (phase) => pair.find((t) => t.phase === phase).median_us,
      );
      const group = document.createElement("article"),
        title = document.createElement("div"),
        change = document.createElement("em");
      change.textContent =
        (after > before ? "增加 " : "减少 ") +
        Math.abs(100 * (after / before - 1)).toFixed(1) +
        "%";
      if (after > before) change.className = "slower";
      title.append(label + " · " + pair[0].hits + " 点", change);
      group.append(title);
      [before, after].forEach((value, j) => {
        const line = document.createElement("div"),
          bar = document.createElement("progress"),
          num = document.createElement("span");
        bar.max = max;
        bar.value = value;
        bar.className = j ? "after" : "before";
        bar.setAttribute("aria-label", label + (j ? "建索引后" : "建索引前"));
        num.textContent = value.toFixed(3);
        line.append(bar, num);
        group.append(line);
      });
      return group;
    }),
  );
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
  const heights = [13, 20, 30, 44];
  const initialAngle = -0.52;
  let angle = initialAngle,
    height = 0,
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
      width / (height ? 15 : width < 480 ? 25 : 23),
      h / (height ? 15 : 13.8),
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
      const old = points.find((p) => p.id === selectedId);
      selected =
        active.find((p) => p.x === old?.x && p.y === old?.y) ??
        active.reduce((a, b) => (magnitude(a) >= magnitude(b) ? a : b));
      selectedId = selected.id;
    }
    const peak = Math.max(...points.map(magnitude));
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
      height = z;
      draw();
    };
    el("levels").append(button);
  }
  el("reset").onclick = () => {
    height = 0;
    angle = initialAngle;
    selectedId = 0;
    draw();
  };
  el("maxPoint").onclick = () => {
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
    const ticket = ++version;
    const frame = Number(slider.value);
    prev.disabled = frame === 0;
    next.disabled = frame === 9;
    el("frameNo").textContent = String(frame).padStart(3, "0");
    el("status").textContent = "正在读取三维点…";
    try {
      const url = new URL("/api/flow", origin);
      url.searchParams.set("frame", String(frame));
      const response = await loadFrame(url);
      if (!response.ok) throw new Error("服务响应 " + response.status);
      const result = await response.json();
      if (ticket !== version) return;
      if (
        result.frame !== frame ||
        result.points.length !== 728 ||
        result.timings.length !== 6
      )
        throw new Error("记录不完整");
      points = result.points;
      renderTimings(el("times"), result.timings);
      el("content").hidden = false;
      el("status").textContent = "";
      draw();
    } catch (error) {
      if (ticket !== version) return;
      el("content").hidden = true;
      const retry = document.createElement("button");
      retry.textContent = "重新连接";
      retry.onclick = render;
      el("status").replaceChildren("流场读取失败，请检查本机实验服务。", retry);
      console.error("流场读取失败", error);
    }
  };
  slider.oninput = render;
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
if (typeof document !== "undefined" && document.getElementById("flow")) {
  const target = new URL("/staff/index.html", location.origin);
  if (location.port === "5173") target.searchParams.set("park", "1");
  target.hash = "flow";
  location.replace(target.href);
}
