import { planRequired } from "./required-route.js";

const kinds = {
  "fixed-gas-low": "低位气体探测器",
  "fixed-gas-high": "高位气体探测器",
  "flame-thermal": "火焰热成像",
  "ptz-camera": "云台摄像机",
  "weather-station": "气象站",
  "sound-light-alarm": "声光报警器",
  "edge-gateway": "边缘网关",
};

const splitIds = (text) => text.toUpperCase().split(/[\s,，、;；]+/).filter(Boolean);
const meters = (n) => Math.round(n).toLocaleString("zh-CN") + " 米";

// The registered network is bidirectional. A road isolated by closures
// cannot be reached even if it lies inside the device's search radius.
function reachableRoads({ network, stops, blocked }) {
  const seen = new Set([stops[0]]), roads = new Set();
  for (const node of seen) {
    for (const { road, next } of network.adjacent.get(node)) {
      if (blocked.has(road.id)) continue;
      roads.add(Number(road.id.slice(2)));
      seen.add(next);
    }
  }
  return roads;
}

export function mountRequired(root, { load, snapshot, apply }) {
  const el = (id) => root.getElementById(id);
  const dialog = el("requiredDialog");
  dialog.setAttribute("aria-labelledby", "requiredTitle");
  dialog.innerHTML = `
    <div class="reqHead">
      <h2 id="requiredTitle">必查设备</h2>
      <div class="reqSettings">
        <label><input type="checkbox" id="requiredKeep"><span id="requiredKeepText"></span></label>
        <label>覆盖半径<select id="requiredRadius">
          <option value="10">10 米</option><option value="25">25 米</option>
          <option value="50">50 米</option><option value="100">100 米</option>
        </select></label>
      </div>
    </div>
    <div class="reqBody">
      <section class="reqList">
        <form id="requiredForm" role="search">
          <input autofocus type="search" id="requiredQuery" placeholder="搜索设备或粘贴多个编号" autocomplete="off"
            aria-label="搜索设备或粘贴多个编号" aria-describedby="requiredHelp">
          <button id="requiredSearch">查询</button>
        </form>
        <p id="requiredHelp">8 台内可单车精确规划，更多设备可用<button id="requiredFleet" type="button">区域调度</button></p>
        <p id="requiredMessage" role="alert" hidden></p>
        <div id="requiredRows"></div>
        <div class="reqPager">
          <span id="requiredTotal" role="status"></span>
          <button id="requiredPrev">上一页</button>
          <span id="requiredPage"></span>
          <button id="requiredNext">下一页</button>
        </div>
      </section>
      <section class="reqPreview">
        <div class="reqSubhead">
          <strong id="requiredCount"></strong>
          <button id="requiredClear">清空</button>
        </div>
        <svg viewBox="0 0 1000 540" role="img" aria-label="园区路线与必查设备位置">
          <image width="1000" height="540" href="./spatial/park.webp"/>
          <rect width="1000" height="540" fill="white" opacity=".22"/>
          <polyline id="requiredLine" fill="none" stroke-width="9" stroke-linejoin="round" stroke-linecap="round"/>
          <g id="requiredMarks"></g>
        </svg>
        <div class="reqSummary"><strong id="requiredLength"></strong><span id="requiredDelta"></span></div>
        <div id="requiredVisits"></div>
      </section>
    </div>
    <div class="reqFooter">
      <span id="requiredStatus" role="status"></span>
      <button id="requiredRetry" hidden>重试</button>
      <button id="requiredCancel">取消</button>
      <button id="requiredApply" disabled>应用路线</button>
    </div>`;
  const query = el("requiredQuery"), keep = el("requiredKeep"),
    radius = el("requiredRadius"), submit = el("requiredApply"),
    rows = el("requiredRows"), visits = el("requiredVisits"),
    message = el("requiredMessage"), status = el("requiredStatus"),
    previous = el("requiredPrev"), next = el("requiredNext");
  let task, available, selected, draft, page, searchTimer, search, calculation;
  const label = (id, text) => { el(id).textContent = text; };
  function warn(text = "") {
    message.hidden = !text;
    message.textContent = text;
  }
  function sync() {
    for (const checkbox of rows.querySelectorAll("input")) {
      checkbox.checked = selected.has(checkbox.value);
    }
    keep.parentElement.hidden = task.stops.length === 2 || selected.size > 8;
    el("requiredClear").disabled = !selected.size;
    label("requiredCount", "已选 " + selected.size + " 台");
  }
  function draw(targets, route) {
    const line = el("requiredLine");
    line.setAttribute("stroke", route ? "#095dc0" : "#576d78");
    line.setAttribute("points", (route ?? task.route)?.points
      .map(({ x, y }) => x + "," + y).join(" ") ?? "");
    const marks = el("requiredMarks");
    marks.replaceChildren();
    for (const item of targets) {
      if (item.x == null || item.y == null) continue;
      const mark = document.createElementNS("http://www.w3.org/2000/svg", "circle");
      mark.setAttribute("cx", item.x);
      mark.setAttribute("cy", item.y);
      mark.setAttribute("r", "13");
      mark.setAttribute("fill", "#dc581e");
      mark.setAttribute("stroke", "#fff");
      mark.setAttribute("stroke-width", "5");
      marks.append(mark);
    }
    const delta = route && task.route ? Math.round(route.meters - task.route.meters) : null;
    label("requiredLength", route ? "最短路线 " + meters(route.meters) : "当前路线");
    label("requiredDelta", delta == null ? "" : delta === 0 ? "里程不变" :
      "比当前" + (delta > 0 ? "多走 " : "少走 ") + meters(Math.abs(delta)));
  }
  function remove(id) {
    selected.delete(id);
    preview();
  }
  function showVisits(items, issues = new Map()) {
    visits.replaceChildren();
    for (const [index, item] of items.entries()) {
      const row = document.createElement("div"),
        name = document.createElement("strong"),
        desc = document.createElement("span"),
        drop = document.createElement("button");
      name.textContent = (item.road ? index + 1 + "　" : "") + item.id;
      desc.textContent = issues.get(item.id) ?? (item.road
        ? "R" + String(item.road).padStart(2, "0") + " · " + item.meters.toFixed(1) + " 米"
        : "");
      row.classList.toggle("reqIssue", issues.has(item.id));
      drop.textContent = "×";
      drop.setAttribute("aria-label", "移除 " + item.id);
      drop.onclick = () => remove(item.id);
      row.append(name, desc, drop);
      visits.append(row);
    }
  }
  function issue(item) {
    if (!item.kind) return "未找到编号";
    if (item.x == null || item.y == null) return "位于底图外";
    if (!item.roads.length) return "半径内无道路";
    if (!item.roads.some(({ road }) => available.has(road))) return "封路后不可达";
  }
  async function preview() {
    calculation?.abort();
    draft = null;
    submit.disabled = true;
    submit.textContent = "应用路线";
    el("requiredRetry").hidden = true;
    status.classList.remove("reqIssue");
    warn();
    sync();
    draw([]);
    showVisits([...selected].map((id) => ({ id })));
    if (selected.size > 8) {
      submit.textContent = "自动分车";
      submit.disabled = false;
      label("requiredLength", "已选 " + selected.size + " 台，等待分车");
      status.textContent = "可继续勾选。分车沿用当前半径与封路，使用各车预设起终点。";
      return;
    }
    if (!selected.size) {
      if (task.ids.length) {
        submit.textContent = "解除必查";
        submit.disabled = false;
        status.textContent = "确认后恢复原任务。";
      } else status.textContent = "勾选设备后自动规划，保持起终点不变。";
      return;
    }
    const controller = new AbortController();
    calculation = controller;
    status.textContent = "正在规划路线…";
    try {
      const { targets } = await load("/api/patrol/targets", {
        ids: JSON.stringify([...selected]), radius: radius.value,
      }, controller.signal);
      if (controller.signal.aborted) return;
      if (targets.length !== selected.size || new Set(targets.map((t) => t.id)).size !== selected.size ||
          targets.some((t) => !selected.has(t.id))) throw new Error("名单不完整");
      const issues = new Map();
      for (const item of targets) {
        const reason = issue(item);
        if (reason) issues.set(item.id, reason);
      }
      const stops = keep.checked ? task.stops : [task.stops[0], task.stops.at(-1)];
      const route = issues.size ? null : planRequired(task.network, stops, task.blocked, targets);
      draw(targets, route);
      if (!route) {
        showVisits(targets, issues);
        status.classList.add("reqIssue");
        status.textContent = issues.size
          ? "有 " + issues.size + " 台无法覆盖，请调整半径、封路或名单。"
          : "路口间无法通行，请检查封路和中间站。";
        return;
      }
      showVisits(route.visits);
      status.textContent = "按途经顺序排列，距离为设备到对应路段的距离。";
      draft = { targets, route };
      submit.disabled = false;
    } catch {
      if (controller.signal.aborted) return;
      status.textContent = "未能核对设备与路段，请重试。";
      el("requiredRetry").hidden = false;
    }
  }
  function listItem(item) {
    const row = document.createElement("label"),
      checkbox = document.createElement("input"),
      id = document.createElement("strong"),
      kind = document.createElement("span");
    checkbox.type = "checkbox";
    checkbox.value = id.textContent = item.id;
    kind.textContent = item.x == null ? "底图外" : kinds[item.kind] ?? item.kind;
    checkbox.onchange = () => {
      if (checkbox.checked) selected.add(item.id);
      else selected.delete(item.id);
      preview();
    };
    row.append(checkbox, id, kind);
    return row;
  }
  async function list(number = 1) {
    clearTimeout(searchTimer);
    search?.abort();
    const controller = new AbortController();
    search = controller;
    const keyword = query.value.trim();
    rows.replaceChildren();
    previous.disabled = next.disabled = true;
    label("requiredPage", "");
    label("requiredTotal", "查询中…");
    try {
      const { total, rows: result } = keyword
        ? await load("/api/devices", {
            keyword, radius: 0, x: 0, y: 0, page: number,
          }, controller.signal)
        : await load("/api/patrol/targets", {
            radius: radius.value, page: number,
          }, controller.signal);
      if (controller.signal.aborted) return;
      page = number;
      const pages = Math.ceil(total / 8);
      label("requiredTotal", (keyword ? "匹配 " : "路旁 ") + total + " 台");
      label("requiredPage", pages ? page + " / " + pages : "");
      previous.disabled = page <= 1;
      next.disabled = page >= pages;
      if (!total) rows.textContent = "没有匹配的设备，请调整搜索条件。";
      else rows.replaceChildren(...result.map(listItem));
      sync();
    } catch {
      if (controller.signal.aborted) return;
      label("requiredTotal", "查询失败");
      const retry = document.createElement("button");
      retry.textContent = "重新查询";
      retry.onclick = () => list(number);
      rows.replaceChildren(retry);
    }
  }
  function dispatch(ids) {
    dialog.close();
    const fleet = el("openFleet");
    if (ids.length) fleet.dispatchEvent(new CustomEvent("fleetIds", { detail: { ids, radius: radius.value } }));
    else fleet.click();
  }
  el("requiredFleet").onclick = () => dispatch([...selected]);
  function batch(ids) {
    const merged = new Set([...selected, ...ids]);
    if (ids.some((id) => !/^[A-Z0-9_-]{1,64}$/.test(id)))
      return warn("编号仅支持字母、数字、短横线与下划线。");
    if (merged.size > 8) return dispatch([...merged]);
    selected = merged;
    query.value = "";
    list();
    preview();
  }
  query.onpaste = (event) => {
    const ids = splitIds(event.clipboardData.getData("text"));
    if (ids.length < 2) return;
    event.preventDefault();
    batch(ids);
  };
  query.oninput = () => {
    clearTimeout(searchTimer);
    search?.abort();
    warn();
    if (splitIds(query.value).length > 1) {
      rows.replaceChildren();
      previous.disabled = next.disabled = true;
      label("requiredPage", "");
      label("requiredTotal", "按回车添加");
    } else if (query.value.trim().length > 80) warn("搜索词最多 80 个字符。");
    else searchTimer = setTimeout(list, 180);
  };
  el("requiredForm").onsubmit = (event) => {
    event.preventDefault();
    const ids = splitIds(query.value);
    if (ids.length > 1) batch(ids);
    else if (query.value.trim().length <= 80) list();
  };
  previous.onclick = () => list(page - 1);
  next.onclick = () => list(page + 1);
  el("requiredClear").onclick = () => { selected.clear(); preview(); };
  el("requiredRetry").onclick = preview;
  keep.onchange = preview;
  radius.onchange = () => {
    if (!query.value.trim()) list();
    preview();
  };
  el("requiredCancel").onclick = () => dialog.close();
  dialog.onclose = () => {
    clearTimeout(searchTimer);
    search?.abort();
    calculation?.abort();
  };
  submit.onclick = () => {
    if (submit.disabled) return;
    if (selected.size > 8) return dispatch([...selected]);
    if (selected.size && !draft) return;
    apply(draft?.targets ?? [], draft?.route ?? null, Number(radius.value), keep.checked);
    dialog.close();
  };
  el("chooseRequired").onclick = () => {
    task = snapshot();
    available = reachableRoads(task);
    selected = new Set(task.ids);
    keep.checked = task.keepStops !== false;
    label("requiredKeepText", "保留原有 " + (task.stops.length - 2) + " 个中间站");
    query.value = "";
    radius.value = String(task.radius);
    dialog.showModal();
    list();
    preview();
  };
}
