import { validateFrame, summarizeFlow } from "./app.js";

const radians = Math.PI / 180;
const initialView = () => ({ yaw: -17, pitch: 40, zoom: 1, focus: false });
const magnitude = (p) => Math.hypot(p.u, p.v, p.w);

// The base image covers 1,000 × 540 m, with its origin at the northwest corner.
export function toPark(point) {
  return { ...point, x: point.x - 457447.93, y: 3854994.9 - point.y };
}

// Orthonormal camera basis. Radius and height share the horizontal metre scale.
export function camera(view, width, height, origin, radius) {
  const angle = view.yaw * radians,
    angleUp = view.pitch * radians;
  const c = Math.cos(angle),
    s = Math.sin(angle);
  const t = Math.sin(angleUp),
    v = Math.cos(angleUp);
  const fit = Math.min(width / 1240, height / 900);
  const scale = view.zoom * (view.focus ? Math.min(width, height) / (radius * 3.4) : fit);
  const center = view.focus ? origin : { x: 500, y: 270, z: 34 };
  function project(p) {
    const dx = p.x - center.x,
      dy = p.y - center.y,
      dz = p.z - center.z;
    const forward = dx * s + dy * c;
    return {
      x: width / 2 + scale * (dx * c - dy * s),
      y: height / 2 + scale * (forward * t - dz * v),
      depth: forward * v + dz * t,
    };
  }
  return { project, scale };
}

function dot(ctx, p, size, color, border = "") {
  ctx.beginPath();
  ctx.arc(p.x, p.y, size, 0, Math.PI * 2);
  ctx.fillStyle = color;
  ctx.fill();
  if (border) {
    ctx.strokeStyle = border;
    ctx.lineWidth = 1.4;
    ctx.stroke();
  }
}

function line(ctx, start, end, color, width = 1) {
  ctx.beginPath();
  ctx.moveTo(start.x, start.y);
  ctx.lineTo(end.x, end.y);
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.stroke();
}

function paintFloor(ctx, image, project) {
  const start = project({ x: 0, y: 0, z: 0 });
  const east = project({ x: 1, y: 0, z: 0 });
  const south = project({ x: 0, y: 1, z: 0 });
  ctx.save();
  ctx.transform(east.x - start.x, east.y - start.y, south.x - start.x, south.y - start.y, start.x, start.y);
  ctx.strokeStyle = "#a7dbef20";
  ctx.lineWidth = 0.7;
  ctx.beginPath();
  for (let i = -2500; i <= 3000; i += 50) {
    ctx.moveTo(i, -2500);
    ctx.lineTo(i, 3000);
    ctx.moveTo(-2500, i);
    ctx.lineTo(3000, i);
  }
  ctx.stroke();
  ctx.drawImage(image, 0, 0, 1000, 540);
  ctx.fillStyle = "#11283745";
  ctx.fillRect(0, 0, 1000, 540);
  ctx.strokeStyle = "#aee0efc4";
  ctx.lineWidth = 1.6;
  ctx.strokeRect(0, 0, 1000, 540);
  ctx.restore();
}

function paintSphere(ctx, camera, center, radius) {
  const location = camera.project(center);
  dot(ctx, location, camera.scale * radius, "#ffc83b1c", "#ffce67");
  ctx.save();
  ctx.setLineDash([3, 4]);
  for (const [u, v] of [
    ["x", "y"],
    ["y", "z"],
    ["x", "z"],
  ]) {
    ctx.beginPath();
    for (let i = 0; i <= 96; i++) {
      const angle = (i * Math.PI) / 48;
      const p = camera.project({
        ...center,
        [u]: center[u] + radius * Math.cos(angle),
        [v]: center[v] + radius * Math.sin(angle),
      });
      ctx.lineTo(p.x, p.y);
    }
    ctx.strokeStyle = "#ffdf8ed6";
    ctx.lineWidth = 1;
    ctx.stroke();
  }
  ctx.restore();
}

function paintCompass(ctx, project, width) {
  const base = { x: width - 41, y: 41 };
  const zero = project({ x: 0, y: 0, z: 0 });
  const north = project({ x: 0, y: -1, z: 0 });
  const angle = Math.atan2(north.y - zero.y, north.x - zero.x);
  const end = (distance, offset = 0) => ({
    x: base.x + distance * Math.cos(angle) - offset * Math.sin(angle),
    y: base.y + distance * Math.sin(angle) + offset * Math.cos(angle),
  });
  dot(ctx, base, 29, "#122634da", "#cbdfe740");
  line(ctx, end(-14), end(11), "#e7f3fd", 2);
  for (const offset of [-5, 5]) line(ctx, end(2, offset), end(11), "#8ef2d4", 2.5);
  const label = end(20);
  ctx.font = "bold 11px sans-serif";
  ctx.textAlign = "center";
  ctx.fillStyle = "#fff";
  ctx.fillText("N", label.x, label.y + 4);
}

function speedColor(ratio) {
  const low = [115, 160, 248],
    middle = [250, 197, 253],
    high = [239, 78, 154];
  const [start, end] = ratio < 0.5 ? [low, middle] : [middle, high];
  const weight = ratio < 0.5 ? ratio * 2 : ratio * 2 - 1;
  return "rgb(" + start.map((v, i) => Math.round(v + weight * (end[i] - v))).join(",") + ")";
}

function paintLabel(ctx, p, width, height, title, accent, above) {
  const direction = above ? -1 : 1;
  ctx.font = 'bold 12px "Microsoft YaHei", sans-serif';
  const size = ctx.measureText(title).width + 18;
  const x = Math.min(width - size - 6, Math.max(6, p.x + 25));
  const y = Math.max(8, Math.min(height - 55, p.y + direction * 44 - 12));
  line(ctx, p, { x, y: y + 12 }, accent, 1.5);
  dot(ctx, p, 5.5, accent, "#ffffff");
  ctx.fillStyle = "#112635";
  ctx.fillRect(x, y, size, 24);
  ctx.fillStyle = accent;
  ctx.fillRect(x, y, 3, 24);
  ctx.fillStyle = "#fff";
  ctx.textAlign = "left";
  ctx.fillText(title, x + 10, y + 16);
}

function paintObjects(ctx, cam, scene, layers, width, height) {
  const { project, scale } = cam;
  const objects = [];
  if (layers.devices) {
    for (const device of scene.devices) {
      const p = project(device);
      if (p.x < -5 || p.x > width + 5) continue;
      line(ctx, project({ ...device, z: 0 }), p, "#a8ffec78");
      objects.push({ ...p, device });
    }
  }
  if (layers.flow) {
    for (const sample of scene.samples) objects.push({ ...project(sample), sample });
  }
  objects.sort((a, b) => a.depth - b.depth);
  for (const p of objects) {
    if (p.sample) {
      const ratio = scene.peak ? magnitude(p.sample) / scene.peak : 0;
      const hue = speedColor(ratio);
      dot(ctx, p, Math.min(5, 1.5 + scale * 0.6 + ratio * 1.6), hue, "#20385f90");
    } else {
      dot(ctx, p, Math.min(3.6, 1 + scale * 0.9), "#84f5e2", "#103b40aa");
    }
  }
  const origin = project(scene.center);
  if (layers.sphere) paintSphere(ctx, cam, scene.center, scene.radius);
  if (layers.devices) {
    for (const match of scene.nearby) dot(ctx, project(match), 4.2, "#ffbb3c", "#6d4212");
    if (scene.selected) {
      const device = project(scene.selected);
      line(ctx, origin, device, "#ffd161", 2);
      paintLabel(ctx, device, width, height, scene.selected.id, "#ffbb3c", false);
    }
  }
  paintLabel(
    ctx,
    origin,
    width,
    height,
    "点 " + scene.point + " · " + scene.center.z + " m",
    "#ff83bb",
    true,
  );
  return objects;
}

function parseScene(result, frame, point, radius) {
  const rawPoints = validateFrame(result, frame);
  const samples = rawPoints.map(toPark);
  const center = samples.find((p) => p.id === point);
  if (
    !center ||
    result.point !== point ||
    result.radius !== radius ||
    !Array.isArray(result.devices) ||
    result.devices.length !== 1062 ||
    !Array.isArray(result.nearby) ||
    !Number.isInteger(result.planarCount) ||
    result.planarCount < result.nearby.length
  )
    throw new Error("三维查询结果不完整");
  const devices = result.devices.map(toPark);
  const catalog = new Map(devices.map((d) => [d.id, d]));
  if (catalog.size !== devices.length || devices.some((d) => ![d.x, d.y, d.z].every(Number.isFinite)))
    throw new Error("设备位置无效");
  const nearby = result.nearby.map(({ id, distance }) => {
    const position = catalog.get(id);
    if (!position || !Number.isFinite(distance) || distance < 0 || distance > radius)
      throw new Error("设备距离无效");
    return { ...position, distance };
  });
  return {
    samples,
    center,
    position: rawPoints.find((p) => p.id === point),
    devices,
    nearby,
    point,
    frame,
    radius,
    planarCount: result.planarCount,
    peak: summarizeFlow(samples).peak,
  };
}

export async function mountScene(host, loadScene) {
  const resource = (path) => new URL(path, import.meta.url).href;
  const image = new Image();
  image.src = resource("./park.webp");
  const [response] = await Promise.all([
    fetch(resource("./scene.html"), { signal: AbortSignal.timeout(8000) }),
    image.decode(),
  ]);
  if (!response.ok) throw new Error("三维界面加载失败");
  const main = new DOMParser().parseFromString(await response.text(), "text/html").querySelector("main");
  if (!main) throw new Error("缺少三维视图");
  const root = host.shadowRoot ?? host.attachShadow({ mode: "open" });
  const style = document.createElement("link");
  style.rel = "stylesheet";
  style.href = resource("./scene.css");
  root.replaceChildren(style, document.importNode(main, true));
  return mountSceneView(root, image, loadScene);
}

export async function mountSceneView(root, image, loadScene) {
  const main = root.querySelector("main");
  const el = (id) => root.getElementById(id);
  const canvas = el("sceneCanvas"),
    ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("浏览器无法显示三维画布");
  const point = el("scenePoint"),
    radius = el("sceneRadius"),
    frame = el("sceneFrame");
  const rows = el("sceneRows"),
    status = el("sceneStatus");
  const devices = el("sceneDevices"),
    flow = el("sceneFlow"),
    sphere = el("sceneSphere");
  let scene,
    drag,
    view = initialView(),
    ticket = 0,
    projected = [];
  function draw() {
    const w = canvas.clientWidth,
      h = canvas.clientHeight;
    if (!scene || !w || !h) return;
    const ratio = Math.min(window.devicePixelRatio, 2);
    canvas.width = Math.round(w * ratio);
    canvas.height = Math.round(h * ratio);
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    const cam = camera(view, w, h, scene.center, scene.radius);
    paintFloor(ctx, image, cam.project);
    projected = paintObjects(
      ctx,
      cam,
      scene,
      {
        devices: devices.checked,
        flow: flow.checked,
        sphere: sphere.checked,
      },
      w,
      h,
    );
    paintCompass(ctx, cam.project, w);
    el("sceneAngle").textContent = "正交投影　俯角 " + Math.round(view.pitch) + "°";
  }
  function focus() {
    view = { ...view, zoom: 1, focus: true };
    draw();
  }
  function choose(match) {
    scene.selected = match;
    devices.checked = true;
    for (const button of rows.children)
      button.setAttribute("aria-pressed", String(match.id === button.dataset.id));
    focus();
    if (window.matchMedia("(max-width: 900px)").matches) canvas.scrollIntoView({ block: "nearest" });
  }
  function render() {
    el("sceneSelection").textContent = "采样点 " + scene.point;
    el("sceneRange").textContent = scene.radius + " 米邻域";
    el("sceneX").textContent = scene.position.x.toFixed(2);
    el("sceneY").textContent = scene.position.y.toFixed(2);
    el("sceneZ").textContent = scene.center.z;
    el("sceneSpeed").textContent = magnitude(scene.center).toFixed(4);
    el("scenePeak").textContent = scene.peak.toFixed(2);
    el("sceneFrameNo").textContent = String(scene.frame).padStart(2, "0");
    el("scenePlanar").textContent = scene.planarCount;
    el("sceneNear").textContent = scene.nearby.length;
    rows.replaceChildren(
      ...scene.nearby.map((match) => {
        const button = document.createElement("button");
        button.className = "row";
        button.dataset.id = match.id;
        button.setAttribute("aria-pressed", "false");
        for (const text of [match.id, match.z.toFixed(2), match.distance.toFixed(2)]) {
          const item = document.createElement("span");
          item.textContent = text;
          button.append(item);
        }
        button.onclick = () => choose(match);
        return button;
      }),
    );
    if (!scene.nearby.length) rows.textContent = "未找到设备，可扩大半径或切换采样点。";
    rows.scrollTop = 0;
    draw();
  }
  async function query() {
    if (!el("sceneForm").reportValidity()) return;
    const version = ++ticket;
    const args = [Number(frame.value), Number(point.value), Number(radius.value)];
    main.setAttribute("aria-busy", "true");
    status.textContent = "正在读取三维空间数据…";
    try {
      const result = await loadScene(...args);
      if (version !== ticket) return;
      scene = parseScene(result, args[0], args[1], args[2]);
      status.textContent = "";
      render();
    } catch (error) {
      if (version !== ticket) return;
      status.textContent = (error.message || "三维查询失败") + "，请重新查询。";
      if (scene) {
        point.value = scene.point;
        radius.value = scene.radius;
        frame.value = scene.frame;
      }
    } finally {
      if (version === ticket) main.removeAttribute("aria-busy");
    }
  }
  el("sceneForm").onsubmit = (event) => {
    event.preventDefault();
    query();
  };
  frame.onchange = query;
  el("sceneZoom").onclick = focus;
  el("sceneReset").onclick = () => {
    view = initialView();
    draw();
  };
  for (const layer of [devices, flow, sphere]) layer.onchange = draw;
  function adjust(yaw, pitch, factor = 1) {
    view = {
      ...view,
      yaw,
      pitch: Math.min(82, Math.max(12, pitch)),
      zoom: Math.min(5, Math.max(0.55, view.zoom * factor)),
    };
    draw();
  }
  canvas.onpointerdown = (event) => {
    if (event.button !== 0 || !scene || drag) return;
    drag = { id: event.pointerId, x: event.clientX, y: event.clientY, view };
    canvas.setPointerCapture(event.pointerId);
  };
  canvas.onpointermove = (event) => {
    if (drag?.id !== event.pointerId) return;
    const dx = event.clientX - drag.x,
      dy = event.clientY - drag.y;
    if (Math.hypot(dx, dy) < 4 && !drag.moved) return;
    drag.moved = true;
    adjust(drag.view.yaw + dx * 0.32, drag.view.pitch - dy * 0.25);
  };
  canvas.onlostpointercapture = () => {
    drag = undefined;
  };
  canvas.onpointerup = (event) => {
    if (drag?.id !== event.pointerId || drag.moved) return;
    const bounds = canvas.getBoundingClientRect();
    const distance = (p) => Math.hypot(p.x - event.clientX + bounds.left, p.y - event.clientY + bounds.top);
    const sample = projected
      .filter((p) => p.sample && distance(p) < 9)
      .sort((a, b) => distance(a) - distance(b))[0];
    if (sample) {
      point.value = sample.sample.id;
      query();
    }
  };
  canvas.addEventListener(
    "wheel",
    (event) => {
      event.preventDefault();
      adjust(view.yaw, view.pitch, event.deltaY > 0 ? 0.9 : 1.1);
    },
    { passive: false },
  );
  canvas.onkeydown = (event) => {
    const moves = new Map([
      ["ArrowLeft", [-6, 0, 1]],
      ["ArrowRight", [6, 0, 1]],
      ["ArrowUp", [0, 4, 1]],
      ["ArrowDown", [0, -4, 1]],
      ["+", [0, 0, 1.12]],
      ["-", [0, 0, 0.89]],
    ]);
    const move = moves.get(event.key);
    if (!move) return;
    event.preventDefault();
    adjust(view.yaw + move[0], view.pitch + move[1], move[2]);
  };
  new ResizeObserver(draw).observe(canvas);
  await query();
}
