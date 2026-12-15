import { candidatePlans } from "./coverage-plans.js";
const kinds = new Map([
  ["fixed-gas-low", "低位气体探测器"],
  ["fixed-gas-high", "高位气体探测器"],
  ["flame-thermal", "火焰热成像"],
  ["ptz-camera", "云台摄像机"],
  ["edge-gateway", "边缘网关"],
]);

export function createCoverage({
  root,
  network,
  query,
  addStop,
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
    plans,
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
    el("earlier").disabled = page <= 1;
    el("later").disabled = page >= pages;
    label("position", "第 " + page + " / " + pages + " 页");
  }
  function showResults(result) {
    const { total, covered, alternate, outside, lost, devices, suggestion } =
      result;
    const counts = { missed: total - covered, covered, lost };
    const percent = (value) => ((100 * value) / total).toFixed(1) + "%";
    open.textContent =
      radius.value + " 米内覆盖 " + covered + " / " + total + "　查看分析 ›";
    label(
      "scopeNote",
      "底图内 " + total + " 台设备参与计算，图外 " + outside + " 台单列。",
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
    } else {
      label("recommend", "暂无可提高覆盖数的补巡点");
      label(
        "impact",
        Object.keys(plans).length === 2
          ? "已达到巡检点上限或没有其他可达路口。"
          : "已比较可加入的单个路口，可调整路线或距离范围。",
      );
      apply.onclick = null;
    }
    const names = {
      missed: "未覆盖",
      covered: "已覆盖",
      lost: "仅另一路线覆盖",
    };
    for (const tab of tabs) {
      const key = tab.dataset.scope;
      tab.textContent = names[key] + " " + counts[key];
      tab.setAttribute("aria-pressed", String(key === scope));
    }
    label(
      "listNote",
      scope === "lost"
        ? otherMode + "能覆盖、" + currentMode + "未覆盖的设备。"
        : "按设备距当前路线的最短距离升序排列。",
    );
    showDevices(devices, counts[scope]);
    show("auditBody", true);
  }
  function load(delay = 0) {
    const ticket = ++version;
    clearTimeout(timer);
    controller?.abort();
    show("retryAudit", false);
    if (!plans) {
      open.disabled = true;
      open.textContent = "无可行路线";
      return;
    }
    open.disabled = false;
    label("queryStatus", "正在查询设备覆盖…");
    el("auditBody").inert = true;
    timer = setTimeout(async () => {
      controller = new AbortController();
      try {
        const result = await query(
          {
            plans: JSON.stringify(plans),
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
        label("queryStatus", "覆盖查询失败，请检查本机空间数据服务。");
        open.textContent = "覆盖查询失败 · 重试";
      } finally {
        if (ticket === version) el("auditBody").inert = false;
      }
    }, delay);
  }
  open.onclick = () => {
    pause();
    audit.showModal();
    if (!el("retryAudit").hidden) load();
  };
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
    load();
  };
  for (const tab of tabs)
    tab.onclick = () => {
      scope = tab.dataset.scope;
      page = 1;
      load();
    };
  return (stops, blocked, isOptimal, route) => {
    currentMode = isOptimal ? "最短路线" : "添加顺序";
    otherMode = isOptimal ? "添加顺序" : "最短路线";
    scope = "missed";
    page = 1;
    plans = route?.meters
      ? candidatePlans(network, stops, blocked, isOptimal, route)
      : null;
    show("auditBody", false);
    label("scopeNote", "");
    open.textContent = "查询设备覆盖…";
    load(120);
  };
}
