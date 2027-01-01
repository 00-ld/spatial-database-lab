import { planFleet } from "./fleet-route.js";

const colors = ["#1460cf", "#007755", "#813eb7", "#b95700"];
const areas = {
  fleetAll: [0, 0, 1000, 540],
  fleetNorth: [0, 0, 1000, 270],
  fleetSouth: [0, 270, 1000, 540],
  fleetWest: [0, 0, 500, 540],
  fleetEast: [500, 0, 1000, 540],
};

const box = ([xmin, ymin, xmax, ymax]) => ({ xmin, ymin, xmax, ymax });
const length = (m) => Math.round(m).toLocaleString("zh-CN") + " 米";
const routeLine = (points) => points.map(({ x, y }) => x + "," + y).join(" ");

function node(tag, text) {
  const item = document.createElement(tag);
  item.textContent = text;
  return item;
}

function shape(tag, attributes) {
  const item = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [key, value] of Object.entries(attributes)) item.setAttribute(key, value);
  return item;
}

export function mountFleet(root, { network, load, snapshot, exportPlan, printPlan }) {
  const el = (id) => root.getElementById(id);
  const dialog = el("fleetDialog");
  dialog.setAttribute("aria-labelledby", "fleetTitle");
  dialog.innerHTML = `
    <div class="fleetTop">
      <h2 id="fleetTitle" tabindex="-1" autofocus>区域调度</h2>
      <div id="fleetCars" role="group" aria-label="参与车辆"></div>
      <label>覆盖半径<select id="fleetRadius">
        <option value="10">10 米</option><option value="25">25 米</option>
        <option value="50" selected>50 米</option><option value="100">100 米</option>
      </select></label>
      <button id="fleetClose" aria-label="关闭区域调度">×</button>
    </div>
    <div class="fleetBody">
      <section class="fleetLeft">
        <div class="fleetTools">
          <div role="group" aria-label="快速选区">
            <button id="fleetAll">全园</button><button id="fleetNorth">北半区</button>
            <button id="fleetSouth">南半区</button><button id="fleetWest">西半区</button>
            <button id="fleetEast">东半区</button>
          </div>
          <span id="fleetArea"></span>
        </div>
        <svg id="fleetMap" viewBox="0 0 1000 540" role="img" aria-label="巡检分区图，拖动框选设备">
          <image width="1000" height="540" href="./spatial/park.webp"/>
          <rect width="1000" height="540" fill="white" opacity=".32"/>
          <path id="fleetShade" fill="#12332c" fill-opacity=".25" fill-rule="evenodd"/>
          <rect id="fleetBorder" stroke="#075346" stroke-width="3" stroke-dasharray="9 5" fill="#6ee9ab" fill-opacity=".09"/>
          <g id="fleetDots"></g><g id="fleetLines"></g>
          <g id="fleetFocus"></g>
        </svg>
        <div class="fleetLegend" id="fleetLegend"></div>
        <div id="fleetHint"></div>
      </section>
      <section class="fleetRight">
        <div class="fleetNumbers">
          <div>选中设备<strong id="fleetTotal"></strong></div>
          <div>已分配<strong id="fleetAssigned"></strong></div>
          <div>未分配<strong id="fleetUnassigned"></strong></div>
        </div>
        <div id="fleetMain">
          <div class="fleetHead"><b>分车方案</b><span id="fleetDistance"></span></div>
          <div id="fleetRoutes"></div>
          <button id="fleetIssues"></button>
          <div id="fleetNote"></div>
        </div>
        <div id="fleetDetail" hidden>
          <div class="fleetHead"><b id="fleetDetailName"></b><button id="fleetOverview">返回总览</button></div>
          <div id="fleetDescription"></div>
          <ol id="fleetList"></ol>
        </div>
      </section>
    </div>
    <div class="fleetBottom">
      <span role="status" id="fleetStatus"></span>
      <button id="fleetRetry" hidden>重试</button>
      <button id="fleetPrint">打印任务单</button>
      <button id="fleetExport">导出调度方案</button>
    </div>`;

  const map = el("fleetMap"), radius = el("fleetRadius");
  const label = (id, text) => { el(id).textContent = text; };
  let task, selected, plan, request, drag, cache;
  let bounds = box(areas.fleetAll), ids = null, area = "fleetAll";
  const color = (id) => colors[task.vehicles.findIndex((car) => car.id === id)];
  function selection({ xmin, ymin, xmax, ymax }) {
    const w = xmax - xmin, h = ymax - ymin;
    const full = w === 1000 && h === 540;
    el("fleetShade").setAttribute("d", full ? "" :
      "M0 0H1000V540H0Z M" + xmin + " " + ymin + "h" + w + "v" + h + "h-" + w + "Z");
    const rect = el("fleetBorder");
    for (const [key, value] of Object.entries({ x: xmin, y: ymin, width: w, height: h }))
      rect.setAttribute(key, value);
    rect.style.display = full ? "none" : "";
  }

  function draw(route, issues = false) {
    const dots = el("fleetDots"), lines = el("fleetLines"), legend = el("fleetLegend");
    dots.replaceChildren();
    lines.replaceChildren();
    legend.replaceChildren();
    el("fleetFocus").replaceChildren();
    const routes = issues ? [] : route ? [route] : plan.routes;
    const palette = new Map();
    function key(tone, text) {
      const marker = node("span", text);
      marker.style.setProperty("--tone", tone);
      legend.append(marker);
    }
    for (const r of routes) {
      const tone = color(r.id);
      for (const v of r.visits) palette.set(v.id, tone);
      key(tone, r.id + " 号车");
      const points = routeLine(r.points);
      for (const [stroke, width] of [["white", 11], [tone, 7]]) {
        lines.append(shape("polyline", { points, stroke, "stroke-width": width }));
      }
    }
    if (!route && plan.unassigned.length) {
      key("#cc2337", "未分配");
      for (const v of plan.unassigned) palette.set(v.id, "#cc2337");
    }
    if (task.blocked.size) {
      key("#482c28", "封路");
      for (const id of task.blocked) {
        const points = routeLine(network.roads.get(id).points);
        lines.append(shape("polyline", { points, stroke: "#482c28", "stroke-width": 8, "stroke-dasharray": "12 5" }));
      }
    }
    const size = palette.size > 300 ? 3.5 : 5.5;
    for (const target of plan.targets) {
      const fill = palette.get(target.id);
      if (fill) dots.append(shape("circle", { cx: target.x, cy: target.y, r: size, fill }));
    }
    if (route) {
      const same = route.start === route.end;
      for (const [id, caption] of same ? [[route.start, "起终"]] : [[route.start, "起"], [route.end, "终"]]) {
        const p = network.places.get(id);
        const x = Math.max(30, Math.min(970, p.x)), y = Math.max(24, Math.min(516, p.y));
        const tag = shape("text", { x, y: y + 7, "text-anchor": "middle" });
        tag.textContent = caption;
        lines.append(shape("circle", {cx: x, cy: y, r: same ? 27 : 21, fill: color(route.id), stroke: "white", "stroke-width": 3}), tag);
      }
    }
    label("fleetHint", issues ? "点选未分配设备可查看位置。图外或未知编号无法定位。"
      : route ? "按预计经过顺序列出设备，点选编号可在图上定位。"
      : "在图上拖动框选设备，松开后自动分车。点击车辆查看路线和清单。");
  }

  function detail(route) {
    el("fleetMain").hidden = true;
    el("fleetDetail").hidden = false;
    draw(route, !route);
    const entries = route ? route.visits : plan.unassigned;
    label("fleetDetailName", (route ? route.id + " 号车" : "未分配") + " · " + entries.length + " 台");
    label("fleetDescription", route
      ? length(route.meters) + " · " + route.start.slice(-2) + " → " + route.end.slice(-2) + " 号路口 · 按经过顺序"
      : "请核对编号、封路与覆盖半径，另行安排未分配设备。");
    const byId = new Map(plan.targets.map((t) => [t.id, t]));
    const list = el("fleetList");
    list.replaceChildren();
    let active;
    for (const [i, entry] of entries.entries()) {
      const target = byId.get(entry.id);
      const row = node("li", ""), button = node("button", "");
      const note = route ? "R" + String(entry.road).padStart(2, "0") + " · 距 " + entry.meters.toFixed(1) + " 米" : entry.reason;
      button.append(node("small", i + 1), node("b", entry.id), node("span", note));
      button.disabled = !target;
      button.onclick = () => {
        active?.setAttribute("aria-pressed", "false");
        button.setAttribute("aria-pressed", "true");
        active = button;
        el("fleetFocus").replaceChildren(...["white", "#102c29"].map((stroke, n) =>
          shape("circle", { cx: target.x, cy: target.y, r: 14, fill: "none", stroke, "stroke-width": n ? 4 : 9 })));
        label("fleetHint", entry.id + " · " + note);
      };
      row.append(button);
      list.append(row);
    }
    list.scrollTop = 0;
  }

  function overview() {
    el("fleetMain").hidden = false;
    el("fleetDetail").hidden = true;
    draw();
  }

  function render() {
    const { routes, unassigned, targets, vehicles, speed } = plan;
    const total = ids ? ids.length : targets.length;
    const assigned = routes.reduce((n, route) => n + route.visits.length, 0);
    if (assigned + unassigned.length !== total) throw new Error("设备数量不一致");
    const distance = routes.reduce((n, route) => n + route.meters, 0);
    label("fleetTotal", total);
    label("fleetAssigned", assigned);
    label("fleetUnassigned", unassigned.length);
    el("fleetUnassigned").classList.toggle("fleetAlert", unassigned.length > 0);
    label("fleetDistance", routes.length + " 辆 · 合计 " + length(distance));
    const cards = el("fleetRoutes");
    for (const car of vehicles) {
      const route = routes.find((r) => r.id === car.id);
      const card = node("button", "");
      card.dataset.car = car.id;
      card.style.setProperty("--tone", color(car.id));
      card.disabled = !route;
      card.append(node("b", car.id + " 号车"), node("strong", route ? route.visits.length + " 台" : "待命"));
      if (route) {
        const mins = (route.meters * 0.06 / speed).toFixed(1);
        card.append(node("span", length(route.meters) + " · " + mins + " 分"));
        card.onclick = () => detail(route);
      }
      cards.append(card);
    }
    const issues = el("fleetIssues");
    issues.hidden = !unassigned.length;
    issues.textContent = "查看 " + unassigned.length + " 台未分配设备及原因 ›";
    label("fleetNote", speed + " km/h 匀速估算，仅计行驶时间。各车使用预设起终点，共用当前封路。");
    label("fleetStatus", !total ? "范围内没有设备，请重新框选。"
      : unassigned.length ? "仍有 " + unassigned.length + " 台未分配，任务单中将单独列出。"
      : "已为全部设备分车。覆盖按距道路的距离计算。");
    overview();
    el("fleetExport").disabled = el("fleetPrint").disabled = !total;
    dialog.dataset.state = "ready";
  }

  function reset() {
    plan = null;
    el("fleetExport").disabled = el("fleetPrint").disabled = true;
    el("fleetRetry").hidden = el("fleetIssues").hidden = el("fleetDetail").hidden = true;
    el("fleetMain").hidden = false;
    for (const name of ["fleetDots", "fleetLines", "fleetFocus", "fleetLegend", "fleetList", "fleetRoutes"])
      el(name).replaceChildren();
    for (const name of ["fleetTotal", "fleetAssigned", "fleetUnassigned"]) label(name, "—");
    for (const name of ["fleetNote", "fleetDistance", "fleetHint"]) label(name, "");
  }

  async function compute() {
    request?.abort();
    const controller = new AbortController();
    request = controller;
    reset();
    dialog.dataset.state = "loading";
    label("fleetStatus", "正在查询设备与可行路线…");
    label("fleetHint", "在图上拖动框选设备，松开后自动分车。");
    label("fleetArea", ids ? "指定清单 · " + ids.length + " 台"
      : area ? "拖动地图框选" : (bounds.xmax - bounds.xmin) + " × " + (bounds.ymax - bounds.ymin) + " 米");
    selection(bounds);
    for (const key of Object.keys(areas)) el(key).setAttribute("aria-pressed", String(area === key));
    const params = { ...bounds, radius: Number(radius.value) };
    const key = JSON.stringify(params);
    try {
      if (cache?.key !== key) {
        const result = await load("/api/patrol/area", params, controller.signal);
        if (controller.signal.aborted) return;
        if (!Array.isArray(result.targets)) throw new Error("设备清单无效");
        cache = { key, targets: result.targets };
      }
      const vehicles = task.vehicles.filter(({ id }) => selected.has(id));
      const index = new Map(cache.targets.map((t) => [t.id, t]));
      const targets = ids ? ids.map((id) => index.get(id)).filter(Boolean) : cache.targets;
      const { blocked, speed } = task;
      const { routes, unassigned } = targets.length
        ? planFleet(network, vehicles, blocked, targets) : { routes: [], unassigned: [] };
      if (ids) {
        for (const id of ids) if (!index.has(id)) unassigned.push({ id, reason: "未找到编号或位于底图外" });
      }
      plan = { bounds, ids, radius: params.radius, vehicles, blocked, speed, routes, unassigned, targets };
      render();
    } catch {
      if (controller.signal.aborted) return;
      reset();
      cache = null;
      dialog.dataset.state = "error";
      el("fleetRetry").hidden = false;
      label("fleetStatus", "未能完成分车，请重试或重新选择区域。");
    }
  }

  function pick(next, key = null) {
    area = key;
    ids = null;
    bounds = next;
    compute();
  }
  for (const [key, values] of Object.entries(areas)) el(key).onclick = () => pick(box(values), key);

  // The SVG has the same aspect ratio and local metre frame as the registered map.
  function point(event) {
    const rect = map.getBoundingClientRect();
    const local = (px, size, max) => Math.max(0, Math.min(max, Math.round(px * max / size)));
    return [local(event.clientX - rect.left, rect.width, 1000), local(event.clientY - rect.top, rect.height, 540)];
  }
  function rectangle(event) {
    const [x, y] = point(event);
    return box([Math.min(x, drag.x), Math.min(y, drag.y), Math.max(x, drag.x), Math.max(y, drag.y)]);
  }
  map.onpointerdown = (event) => {
    if (!event.isPrimary || event.button !== 0 || drag) return;
    const [x, y] = point(event);
    map.setPointerCapture(event.pointerId);
    drag = { x, y, id: event.pointerId };
  };
  map.onpointermove = (event) => {
    if (drag?.id === event.pointerId) selection(rectangle(event));
  };
  map.onpointerup = (event) => {
    if (drag?.id !== event.pointerId) return;
    const next = rectangle(event);
    drag = null;
    if (next.xmax > next.xmin && next.ymax > next.ymin) pick(next);
    else selection(bounds);
  };
  map.onlostpointercapture = map.onpointercancel = (event) => {
    if (drag?.id !== event.pointerId) return;
    drag = null;
    selection(bounds);
  };

  function open() {
    task = snapshot();
    if (!selected) selected = new Set(task.vehicles.map((car) => car.id));
    const cars = el("fleetCars");
    cars.replaceChildren(node("span", "参与车辆"));
    function sync() {
      for (const input of cars.querySelectorAll("input"))
        input.disabled = input.checked && selected.size === 1;
    }
    for (const car of task.vehicles) {
      const control = node("label", ""), check = node("input", "");
      check.type = "checkbox";
      check.value = car.id;
      check.checked = selected.has(car.id);
      control.title = car.start.slice(-2) + " → " + car.end.slice(-2) + " 号路口";
      control.append(check, car.id + " 号车");
      cars.append(control);
      check.onchange = () => {
        if (check.checked) selected.add(car.id);
        else selected.delete(car.id);
        sync();
        compute();
      };
    }
    sync();
    dialog.showModal();
    dialog.querySelector(".fleetBody").scrollTop = 0;
    compute();
  }
  el("openFleet").onclick = open;
  el("openFleet").addEventListener("fleetIds", (event) => {
    radius.value = event.detail.radius;
    ids = [...new Set(event.detail.ids.map((id) => id.trim().toUpperCase()).filter(Boolean))];
    bounds = box(areas.fleetAll);
    area = null;
    open();
  });
  el("fleetIssues").onclick = () => detail(null);
  el("fleetOverview").onclick = overview;
  el("fleetClose").onclick = () => dialog.close();
  el("fleetRetry").onclick = radius.onchange = compute;
  el("fleetExport").onclick = () => { if (plan) exportPlan(plan); };
  el("fleetPrint").onclick = () => { if (plan) printPlan(plan); };
  dialog.onclose = () => {
    if (dialog.open) return;
    request?.abort();
    drag = cache = null;
    reset();
    dialog.dataset.state = "closed";
  };
}
