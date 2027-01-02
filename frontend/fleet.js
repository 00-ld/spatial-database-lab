import { fieldBar, fieldDialogs, mountField } from "./fleet-panel.js";
import { mountDeadline, scheduleInBackground, finishAt } from "./fleet-deadline.js";
import { planFleet } from "./fleet-route.js";

const colors = ["#1460cf", "#007755", "#813eb7", "#b95700"];
const areas = {
  fleetAll: [0, 0, 1000, 540],
  fleetNorth: [0, 0, 1000, 270],
  fleetSouth: [0, 270, 1000, 540],
  fleetWest: [0, 0, 500, 540],
  fleetEast: [500, 0, 1000, 540],
};

/** @param {number[]} coordinates */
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

export function mountFleet(root, { network, load, saveRecord, snapshot, exportPlan, printPlan, createOrder }) {
  const el = (id) => root.getElementById(id);
  const dialog = el("fleetDialog");
  dialog.setAttribute("aria-labelledby", "fleetTitle");
  dialog.innerHTML = `
    <div class="fleetTop">
      <h2 id="fleetTitle" tabindex="-1" autofocus>区域调度</h2>
      <div class="fleetModes" role="group" aria-label="调度方式">
        <button id="fleetRegular" aria-pressed="true">按台数分车</button>
        <button id="fleetTimed" aria-pressed="false">按时调度</button>
      </div>
      <div id="fleetCars" role="group" aria-label="参与车辆"></div>
      <label>覆盖半径<select id="fleetRadius">
        <option value="10">10 米</option><option value="25">25 米</option>
        <option value="50" selected>50 米</option><option value="100">100 米</option>
      </select></label>
      <button id="fleetClose" aria-label="关闭区域调度">×</button>
    </div>
    <div class="fleetBody">
      <div id="fleetConfig" hidden>
        <label>出发<input type="datetime-local" id="fleetDeparture" required></label>
        <label>截止<input type="datetime-local" id="fleetDeadline" required></label>
        <label>每台检查<input type="number" id="fleetService" min="0.1" max="1440" step="0.1" placeholder="自动估算">分钟</label>
        <label class="fieldToggle"><input id="fleetField" type="checkbox">现场巡检</label>
        <button id="fleetEdit" aria-haspopup="dialog">单台设置</button>
      </div>
      <section class="fleetLeft">
        <div class="fleetTools">
          <div role="group" aria-label="快速选区">
            <button id="fleetAll">全园</button><button id="fleetNorth">北半区</button>
            <button id="fleetSouth">南半区</button><button id="fleetWest">西半区</button>
            <button id="fleetEast">东半区</button>
          </div>
          <span id="fleetArea"></span>
        </div>
        ${fieldBar}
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
        <div id="fleetHistory" hidden role="status"></div>
        <details id="fleetTransfers" hidden></details>
      </section>
      <section class="fleetRight">
        <div class="fleetNumbers">
          <div>选中设备<strong id="fleetTotal"></strong></div>
          <div>已分配<strong id="fleetAssigned"></strong></div>
          <div>未分配<strong id="fleetUnassigned"></strong></div>
        </div>
        <div id="fleetAdvice" hidden>
          <strong id="fleetRecommendation"></strong><b id="fleetFinish"></b>
          <span id="fleetSpread"></span>
        </div>
        <div id="fleetMain">
          <div class="fleetHead"><b>分车方案</b><span id="fleetDistance"></span></div>
          <div id="fleetRoutes"></div>
          <button id="fleetIssues"></button>
          <table id="fleetOptions" hidden>
            <thead><tr><th>车数</th><th>车号</th><th>最晚完工</th><th>结果</th></tr></thead>
            <tbody></tbody>
          </table>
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
      <button id="issueOrder" hidden>生成工单</button>
    </div>
    <dialog id="issueDialog" aria-labelledby="issueTitle">
      <form id="issueForm">
        <h2 id="issueTitle">生成巡检工单</h2>
        <label>工单名称<input id="issueName" maxlength="60" required /></label>
        <p id="issueSummary"></p>
        <p role="alert" id="issueError"></p>
        <div class="fleetBottom"><button type="button" id="issueCancel">取消</button>
          <button id="issueSubmit">确认生成</button></div>
      </form>
    </dialog>
    ${fieldDialogs}
    <dialog id="fleetEditor" aria-labelledby="fleetEditorTitle">
      <h2 id="fleetEditorTitle">单台检查时间</h2>
      <p>单位为分钟。单独设置优先，留空沿用统一时间、设备历史中位数或类型预估。调整仅在本页有效。</p>
      <div class="serviceTools">
        <input type="search" id="fleetSearch" placeholder="搜索设备编号" aria-label="搜索设备编号">
        <span id="fleetMatch"></span><button id="fleetDefaults">清除本区设置</button>
      </div>
      <div id="fleetDurations"></div>
      <div class="serviceTools">
        <button id="fleetCancel">取消</button>
        <button id="fleetSave">保存并重算</button>
      </div>
    </dialog>`;

  const map = el("fleetMap"), radius = el("fleetRadius");
  const label = (id, text) => { el(id).textContent = text; };
  let task, selected, plan, request, drag, cache;
  const deadline = mountDeadline(el, compute, () => plan);
  const field = mountField(el, {
    compute, getPlan: () => plan, saveRecord, reschedule,
    refresh() { cache = null; compute(); },
  });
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
      for (const v of r.visits) palette.set(v.id, v.completed ? "#798986" : tone);
      key(tone, r.id + " 号车");
      const points = routeLine(r.points);
      for (const [stroke, width] of [["white", 11], [tone, 7]]) {
        lines.append(shape("polyline", { points, stroke, "stroke-width": width }));
      }
    }
    if (routes.some((r) => r.completed)) key("#798986", "已完成");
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
      : plan.timing?.progress ? "点击车辆核对执行清单，灰色设备已完成。"
      : "在图上拖动框选设备，松开后自动分车。点击车辆查看路线和清单。");
  }

  function detail(route) {
    el("fleetMain").hidden = true;
    el("fleetDetail").hidden = false;
    draw(route, !route);
    const entries = route ? route.visits : plan.unassigned;
    label("fleetDetailName", (route ? route.id + " 号车" : "未分配") + " · " + entries.length + " 台");
    label("fleetDescription", route && plan.timing?.walkSpeed
      ? length(route.meters) + " · 抵达路边时刻及检查时长 · 点选查看往返耗时"
      : route && plan.timing
      ? length(route.meters) + " · " + route.start.slice(-2) + " → " + route.end.slice(-2) + " 号路口 · 下列为到达时间与检查耗时"
      : route
      ? length(route.meters) + " · " + route.start.slice(-2) + " → " + route.end.slice(-2) + " 号路口 · 按经过顺序"
      : "请核对编号、封路与覆盖半径，另行安排未分配设备。");
    const byId = new Map(plan.targets.map((t) => [t.id, t]));
    const list = el("fleetList");
    list.replaceChildren();
    let active;
    for (const [i, entry] of entries.entries()) {
      const target = byId.get(entry.id);
      const row = node("li", ""), button = node("button", "");
      const note = route && plan.timing
        ? (entry.completed ? "已完成 · " : "") + finishAt(plan.timing.departure, entry.arrivalSeconds) + " · " + Number((entry.serviceSeconds / 60).toFixed(2)) + " 分"
        : route ? "R" + String(entry.road).padStart(2, "0") + " · 距 " + entry.meters.toFixed(1) + " 米" : entry.reason;
      button.append(node("small", i + 1), node("b", entry.id), node("span", note));
      button.disabled = !target;
      button.onclick = () => {
        active?.setAttribute("aria-pressed", "false");
        button.setAttribute("aria-pressed", "true");
        active = button;
        el("fleetFocus").replaceChildren(...["white", "#102c29"].map((stroke, n) =>
          shape("circle", { cx: target.x, cy: target.y, r: 14, fill: "none", stroke, "stroke-width": n ? 4 : 9 })));
        label("fleetHint", entry.id + " · " + note + (route && plan.timing?.walkSpeed
          ? " · 停车 " + entry.parkingSeconds + " 秒 · 步行往返 " + entry.walkingSeconds + " 秒 · " +
            (target.serviceSource === "history" ? "历史 " + target.historyCount + " 次" :
              target.serviceSource === "type" ? "类型预估" : "手动设置") : ""));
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
    const { routes, unassigned, targets, vehicles, speed, timing } = plan;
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
      if (timing && !route) continue;
      const card = node("button", "");
      card.dataset.car = car.id;
      card.style.setProperty("--tone", color(car.id));
      card.disabled = !route;
      card.append(node("b", car.id + " 号车"), node("strong", route ? route.visits.length + " 台" : "待命"));
      if (route) {
        if (timing) {
          card.append(node("span", finishAt(timing.departure, route.finishSeconds) + " 完工"));
          if (timing.walkSpeed) {
            const mins = (s) => Number((s / 60).toFixed(1));
            card.append(node("small", "行车 " + mins(route.drivingSeconds) + " · 停车 " +
              mins(route.parkingSeconds) + " · 步行 " + mins(route.walkingSeconds) +
              " · 检查 " + mins(route.serviceSeconds) + " 分"));
            if (timing.progress) card.append(node("small", "已完成 " + route.completed + " 台 · 延误 " +
              mins(route.delaySeconds) + " 分"));
          } else card.append(node("small", length(route.meters) + " · 行驶 " + (route.drivingSeconds / 60).toFixed(1) +
            " 分 · 检查 " + Number((route.serviceSeconds / 60).toFixed(2)) + " 分"));
        } else {
          const mins = (route.meters * 0.06 / speed).toFixed(1);
          card.append(node("span", length(route.meters) + " · " + mins + " 分"));
        }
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
    deadline.render(plan);
    field.render(plan);
    overview();
    el("fleetExport").disabled = el("fleetPrint").disabled = !total;
    el("issueOrder").disabled = !assigned || unassigned.length > 0;
    el("issueOrder").title = unassigned.length ? "请先调整范围或半径，为所有设备分车" : "";
    dialog.dataset.state = "ready";
  }

  function reset() {
    plan = null;
    deadline.clear();
    field.clear();
    el("fleetExport").disabled = el("fleetPrint").disabled = true;
    el("issueOrder").disabled = true;
    el("fleetRetry").hidden = el("fleetIssues").hidden = el("fleetDetail").hidden = true;
    el("fleetMain").hidden = false;
    for (const name of ["fleetDots", "fleetLines", "fleetFocus", "fleetLegend", "fleetList", "fleetRoutes"])
      el(name).replaceChildren();
    for (const name of ["fleetTotal", "fleetAssigned", "fleetUnassigned"]) label(name, "—");
    for (const name of ["fleetNote", "fleetDistance", "fleetHint"]) label(name, "");
  }

  async function reschedule(progress) {
    const previous = plan;
    const { targets, vehicles, blocked, speed, routes, timing } = previous;
    dialog.dataset.state = "loading";
    try {
      const result = await scheduleInBackground({
        network, vehicles, blocked, targets, speed, budgetSeconds: timing.budgetSeconds,
        parkingSeconds: timing.parkingSeconds, walkSpeed: timing.walkSpeed,
        live: { routes, progress },
      }, request.signal);
      if (previous !== plan) throw new Error("计划已变更");
      const { finishSeconds, spreadSeconds, previousFinishSeconds, transfers } = result;
      plan = { ...previous, routes: result.routes, timing: { ...timing, progress, transfers,
        previousFinishSeconds, finishSeconds, spreadSeconds, options: [],
        onTime: !previous.unassigned.length && finishSeconds <= timing.budgetSeconds } };
      el("fleetRoutes").replaceChildren();
      render();
    } catch (error) {
      if (dialog.open) {
        plan = previous;
        el("fleetRoutes").replaceChildren();
        render();
      }
      throw error;
    }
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
    const timing = deadline.config();
    const settings = field.settings(Boolean(timing));
    if (timing) Object.assign(timing, settings);
    if (timing?.error) {
      dialog.dataset.state = "invalid";
      label("fleetStatus", timing.error);
      el("fleetStatus").classList.add("late");
      return;
    }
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
      const raw = ids ? ids.map((id) => index.get(id)).filter(Boolean) : cache.targets;
      const { blocked, speed } = task;
      const targets = timing ? deadline.withDurations(raw) : raw;
      let result = { routes: [], unassigned: [], options: [], onTime: false, finishSeconds: 0, spreadSeconds: 0 };
      if (targets.length && timing) {
        label("fleetStatus", "正在比较出车方案和检查时间…");
        result = await scheduleInBackground({
          network, vehicles, blocked, targets, speed, budgetSeconds: timing.budgetSeconds, ...settings,
        }, controller.signal);
        if (controller.signal.aborted) return;
      } else if (targets.length) result = { ...result, ...planFleet(network, vehicles, blocked, targets) };
      const { routes, unassigned } = result;
      if (ids) {
        for (const id of ids) if (!index.has(id)) unassigned.push({ id, reason: "未找到编号或位于底图外" });
      }
      plan = { bounds, ids, radius: params.radius, vehicles, blocked, speed, routes, unassigned, targets };
      if (timing) {
        const { options, onTime, finishSeconds, spreadSeconds } = result;
        plan = { ...plan, timing: { ...timing, finishSeconds, spreadSeconds,
          onTime: !unassigned.length && onTime,
          options: unassigned.length ? options.map((o) => ({ ...o, onTime: false })) : options } };
      }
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
    if (plan?.timing?.progress || !event.isPrimary || event.button !== 0 || drag) return;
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
    cars.replaceChildren(node("span", dialog.classList.contains("timed") ? "可用车辆" : "参与车辆"));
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
  el("fleetClose").onclick = () => { if (field.canLeave()) dialog.close(); };
  dialog.oncancel = (event) => { if (!field.canLeave()) event.preventDefault(); };
  el("fleetRetry").onclick = radius.onchange = compute;
  el("fleetExport").onclick = () => { if (plan) exportPlan(plan); };
  el("fleetPrint").onclick = () => { if (plan) printPlan(plan); };
  el("issueOrder").hidden = !createOrder;
  const issue = el("issueDialog");
  const submit = el("issueSubmit");
  const cancel = el("issueCancel");
  let draft;
  el("issueOrder").onclick = () => {
    if (!plan || plan.unassigned.length) return;
    if (draft?.plan !== plan) {
      draft = { plan, id: crypto.randomUUID() };
      el("issueName").value = new Date().toLocaleDateString("zh-CN") + " 区域巡检";
    }
    const visits = plan.routes.flatMap((route) => route.visits);
    const completed = visits.filter((visit) => visit.completed).length;
    label("issueSummary", "共 " + visits.length + " 台设备，其中 " + completed +
      " 台将按已上报进度登记完成。生成后在工作台逐台核查，调度草稿将关闭。" +
      (plan.timing ? "工单不含时限、延误和转交明细。需要保留时请先取消并导出调度方案。" : ""));
    label("issueError", "");
    issue.showModal();
  };
  cancel.onclick = () => issue.close();
  issue.oncancel = (event) => { if (submit.disabled) event.preventDefault(); };
  el("issueForm").onsubmit = async (event) => {
    event.preventDefault();
    if (submit.disabled || draft.plan !== plan) return;
    submit.disabled = cancel.disabled = true;
    try {
      await createOrder(plan, draft.id, el("issueName").value.trim());
      issue.close();
      dialog.close();
      location.hash = "desk";
    } catch (error) {
      label("issueError", error.message || "工单保存失败，请重试");
    } finally {
      submit.disabled = cancel.disabled = false;
    }
  };
  dialog.onclose = () => {
    if (dialog.open) return;
    request?.abort();
    drag = cache = null;
    field.lock(false);
    reset();
    dialog.dataset.state = "closed";
  };
}
