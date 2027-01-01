// A task has at most four distance thresholds. Only the recommendation depends
// on additional stops. Always fetch the visible page through the authenticated API.
export function coverageReader(plans, query) {
  const all = JSON.stringify(plans);
  const pair = JSON.stringify({ 0: plans[0], "-1": plans[-1] });
  const suggestions = new Map();
  return async (params, signal) => {
    const { radius } = params;
    const haveSuggestion = suggestions.has(radius);
    const data = await query(
      { ...params, plans: haveSuggestion ? pair : all },
      signal,
    );
    signal.throwIfAborted();
    if (!haveSuggestion) suggestions.set(radius, data.suggestion);
    return { ...data, suggestion: suggestions.get(radius) };
  };
}

export function coverageCounts({ total, covered, alternate, lost }) {
  const shared = alternate - lost;
  return { missed: total - covered, covered, shared, only: covered - shared, lost };
}

const kinds = new Map([
  ["fixed-gas-low", "低位气体探测器"],
  ["fixed-gas-high", "高位气体探测器"],
  ["flame-thermal", "火焰热成像"],
  ["ptz-camera", "云台摄像机"],
  ["weather-station", "气象站"],
  ["sound-light-alarm", "声光报警器"],
  ["edge-gateway", "边缘网关"],
]);

export function createCoverage({
  root,
  query,
  addStop,
  switchOrder,
  nameOf,
  locate,
  pause,
}) {
  const el = (id) => root.getElementById(id);
  const audit = el("audit"),
    radius = el("radius"),
    open = el("openAudit"),
    apply = el("applyStop");
  const tabs = root.querySelectorAll("[data-scope]");
  let page = 1,
    scope = "missed",
    version = 0,
    timer,
    controller,
    readPage,
    canAdd,
    canSwitch,
    required,
    distanceDelta,
    currentMode,
    otherMode;
  const show = (id, visible) => {
    el(id).hidden = !visible;
  };
  const label = (id, value) => {
    el(id).textContent = value;
  };
  function showDevices(devices, count) {
    const body = el("devices");
    body.replaceChildren();
    for (const device of devices) {
      const row = body.insertRow();
      for (const value of [
        device.id,
        kinds.get(device.kind) ?? device.kind,
        device.model ?? "—",
        device.meters.toFixed(2) + " m",
      ]) {
        row.insertCell().textContent = value;
      }
      row.cells[0].dataset.detail =
        (kinds.get(device.kind) ?? device.kind) + " · " + (device.model ?? "—");
      const focus = document.createElement("button");
      focus.textContent = "定位";
      focus.setAttribute("aria-label", "定位 " + device.id);
      focus.onclick = () => {
        audit.close();
        locate(device);
      };
      row.insertCell().append(focus);
    }
    if (!devices.length) {
      const cell = body.insertRow().insertCell();
      cell.colSpan = 5;
      cell.textContent = "此分类下没有设备";
    }
    const pages = Math.max(1, Math.ceil(count / 8));
    el("printCoverage").disabled = !devices.length;
    el("earlier").disabled = page <= 1;
    el("later").disabled = page >= pages;
    label("position", count ? "第 " + page + " / " + pages + " 页" : "暂无记录");
  }
  function showResults(result) {
    const { total, covered, alternate, outside, devices, suggestion } = result;
    const counts = coverageCounts(result);
    const delta = covered - alternate;
    const mileage = distanceDelta === 0
      ? "里程相同"
      : (distanceDelta > 0 ? "多走 " : "少走 ") +
        Math.abs(distanceDelta).toLocaleString("zh-CN") + " 米";
    const difference = delta === 0
      ? "覆盖总数相同"
      : (delta > 0 ? "多覆盖 " : "少覆盖 ") + Math.abs(delta) + " 台";
    label(
      "tradeoff",
      canSwitch
        ? "当前路线" + mileage + "，" + difference + "。"
        : required ? "当前已按必查设备自动规划。" : "两种顺序的行驶路线相同。",
    );
    label("useAlternate", "改用" + otherMode);
    el("useAlternate").hidden = required || !canSwitch;
    el("otherBar").parentElement.hidden = required && !canSwitch;
    el("applyStop").parentElement.hidden = required && !canSwitch;
    if (required && !canSwitch && !["missed", "covered"].includes(scope)) scope = "missed";
    const percent = (value) => total ? ((100 * value) / total).toFixed(1) + "%" : "—";
    open.textContent =
      radius.value + " 米内覆盖 " + covered + " / " + total + "　查看分析 ›";
    label(
      "scopeNote",
      el("car").value + "　·　图内 " + total.toLocaleString("zh-CN") +
        " 台，图外 " + outside + " 台",
    );
    for (const [key, mode, count] of [
      ["current", currentMode, covered],
      ["other", otherMode, alternate],
    ]) {
      label(key + "Mode", mode + (key === "current" ? " · 当前" : ""));
      const bar = el(key + "Bar");
      bar.max = total;
      bar.value = count;
      bar.setAttribute("aria-label", mode + "覆盖数");
      label(key + "Total", count + " 台 · " + percent(count));
    }
    show("applyStop", !!suggestion);
    if (suggestion) {
      const id = "n-" + String(suggestion.stop).padStart(3, "0");
      label(
        "recommend",
        "建议补巡 " + nameOf(id) + "　净增 " + suggestion.net + " 台",
      );
      const delta = suggestion.extraMeters;
      label(
        "impact",
        (delta >= 0 ? "多走 " : "少走 ") +
          Math.abs(delta).toLocaleString("zh-CN") +
          " 米，" +
          (suggestion.dropped
            ? "新增 " +
              suggestion.gained +
              " 台，原有 " +
              suggestion.dropped +
              " 台不再覆盖"
            : "保留原有覆盖") +
          "，合计 " +
          (covered + suggestion.net) +
          " 台。",
      );
      apply.onclick = () => {
        audit.close();
        addStop(id);
      };
    } else if (required) {
      label("recommend", "已保留必查设备");
      label("impact", "对比路线只考虑路口。请在必查设备中调整名单和半径。");
      apply.onclick = null;
    } else {
      label("recommend", "暂无可提高覆盖数的补巡点");
      label(
        "impact",
        !canAdd
          ? "已达到巡检点上限或没有其他可达路口。"
          : "已比较可加入的单个路口，可调整路线或距离范围。",
      );
      apply.onclick = null;
    }
    const names = {
      missed: "未覆盖",
      covered: "已覆盖",
      shared: "共同覆盖",
      only: "仅当前覆盖",
      lost: "仅另一方案覆盖",
    };
    for (const tab of tabs) {
      const key = tab.dataset.scope;
      tab.hidden = required && !canSwitch && !["missed", "covered"].includes(key);
      tab.textContent = names[key] + " " + counts[key];
      tab.setAttribute("aria-pressed", String(key === scope));
    }
    label(
      "listNote",
      ({
        shared: "两种方案均覆盖的设备。",
        only: currentMode + "能覆盖、" + otherMode + "未覆盖的设备。",
        lost: otherMode + "能覆盖、" + currentMode + "未覆盖的设备。",
      }[scope] ?? "") + "按距当前路线的最短距离升序排列。",
    );
    showDevices(devices, counts[scope]);
    show("auditBody", true);
  }
  function load(delay = 0) {
    const ticket = ++version;
    clearTimeout(timer);
    controller?.abort();
    show("retryAudit", false);
    if (!readPage) {
      open.disabled = true;
      open.textContent = "无可行路线";
      return;
    }
    open.disabled = false;
    label("queryStatus", "正在查询设备覆盖…");
    el("auditBody").inert = true;
    el("auditBody").setAttribute("aria-busy", "true");
    timer = setTimeout(async () => {
      controller = new AbortController();
      try {
        const result = await readPage(
          {
            radius: radius.value,
            page: String(page),
            scope,
          },
          controller.signal,
        );
        if (ticket !== version) return;
        showResults(result);
        label("queryStatus", "");
      } catch (error) {
        if (ticket !== version) return;
        show("auditBody", false);
        show("retryAudit", true);
        label("queryStatus", "暂时无法获取覆盖数据，请稍后重试。");
        open.textContent = "覆盖查询失败 · 重试";
      } finally {
        if (ticket === version) {
          el("auditBody").inert = false;
          el("auditBody").removeAttribute("aria-busy");
        }
      }
    }, delay);
  }
  open.onclick = () => {
    pause();
    audit.showModal();
    if (!el("retryAudit").hidden) load();
  };
  el("useAlternate").onclick = switchOrder;
  el("closeAudit").onclick = () => audit.close();
  el("retryAudit").onclick = () => load();
  el("earlier").onclick = () => {
    page--;
    load();
  };
  el("later").onclick = () => {
    page++;
    load();
  };
  radius.onchange = () => {
    page = 1;
    show("auditBody", false);
    open.textContent = "查询设备覆盖…";
    load();
  };
  for (const tab of tabs)
    tab.onclick = () => {
      scope = tab.dataset.scope;
      page = 1;
      load();
    };
  return (plans, isOptimal, currentMeters, alternateMeters, hasRequired = false) => {
    required = hasRequired;
    currentMode = isOptimal ? "最短路线" : "添加顺序";
    otherMode = isOptimal ? "添加顺序" : "最短路线";
    if (required) {
      currentMode = "必查路线";
      otherMode = "仅巡路口";
    }
    // Only an in-dialog order switch keeps the comparison open. Follow the
    // same exclusive set even though the two route labels have swapped.
    scope = audit.open ? ({ lost: "only", only: "lost" }[scope] ?? scope) : "missed";
    page = 1;
    readPage = plans ? coverageReader(plans, query) : null;
    canAdd = plans && Object.keys(plans).length > 2;
    canSwitch = plans && plans[0].join(",") !== plans[-1].join(",");
    distanceDelta = plans ? Math.round(currentMeters - alternateMeters) : 0;
    show("auditBody", false);
    label("scopeNote", "");
    open.textContent = "查询设备覆盖…";
    load(120);
  };
}
