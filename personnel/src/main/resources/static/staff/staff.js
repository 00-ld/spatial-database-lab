"use strict";
import { createSpatialReader } from "./spatial/portal-spatial.js";
import { mountDesk } from "./desk.js";

/** @template {Element} T
 * @param {string} id
 * @param {{new(): T}} kind
 * @returns {T}
 */
function element(id, kind) {
  const el = document.getElementById(id);
  if (!(el instanceof kind)) throw new Error("页面组件加载失败");
  return el;
}
const byId = (id) => element(id, HTMLElement);
const getForm = (id) => element(id, HTMLFormElement);
const button = (id) => element(id, HTMLButtonElement);
const dialog = (id) => element(id, HTMLDialogElement);
function show(id, visible) {
  byId(id).hidden = !visible;
}
function note(message, isError = false) {
  const node = byId("notice");
  node.textContent = message;
  if (message && !isError)
    window.setTimeout(() => {
      if (node.textContent === message) node.textContent = "";
    }, 3500);
  byId("notice").classList.toggle("error", isError);
}
function field(form, name) {
  const el = form.elements.namedItem(name);
  if (!(el instanceof HTMLInputElement || el instanceof HTMLSelectElement))
    throw new Error("缺少输入项");
  return el;
}
function readValues(form) {
  return Object.fromEntries(
    [...new FormData(form)].map(([key, val]) => [key, String(val)]),
  );
}

const filters = getForm("filters");
const profile = getForm("profile");
const account = getForm("account");
const isPark = location.port === "5173";
const links = Array.from(document.querySelectorAll("nav a[data-page]"));
const labels = new Map(
  links.map((link) => [link.getAttribute("data-page"), link.textContent]),
);

const spatial = byId("spatial");

const spatialOrigin = "http://localhost:8765";
const sceneLink = document.querySelector('[data-page="scene"]');
if (sceneLink instanceof HTMLElement) sceneLink.hidden = false;
function currentPage() {
  const key = location.hash.slice(1);
  if (key === "map") return "flow";
  return labels.has(key) ? key : "desk";
}

function start() {
  let isAdmin = false,
    selectedId = 0,
    page = 1,
    version = 0,
    applied = { keyword: "", status: "", department: "" };
  const size = 10;

  const pages = { teams: 1, accounts: 1 };
  let patrolReady,
    startDeviceSearch = false;
  const root = spatial.attachShadow({ mode: "open" });
  let shouldDispatch = false;
  const desk = mountDesk(element, request, note, () => isAdmin, () => {
    shouldDispatch = true;
    location.hash = "flow";
  });
  async function mountPatrol() {
    const [template, modules] = await Promise.all([
      fetch("./spatial/index.html", { signal: AbortSignal.timeout(8000) }),
      import("./spatial/patrol.js"),
    ]);
    if (!template.ok) throw new Error("缺少巡检组件");
    const fragment = new DOMParser().parseFromString(
      await template.text(),
      "text/html",
    );
    const panel = fragment.querySelector("main");
    if (!panel) throw new Error("巡检组件未就绪");
    panel.removeAttribute("hidden");
    const style = document.createElement("link");
    style.rel = "stylesheet";
    style.href = "./spatial/patrol.css";
    root.replaceChildren(style, document.importNode(panel, true));
    const inspectTask = await modules.mountPatrol(
      root,
      requestRoads,
      queryCoverage,
      (params, signal) => queryCoverage(params, signal, true),
      async (path, params, signal) => {
        if (!["/api/devices", "/api/patrol/targets", "/api/patrol/area"].includes(path))
          throw new Error("设备查询路径无效");
        const url = new URL(path, spatialOrigin);
        url.search = new URLSearchParams(params).toString();
        const response = await fetch(url, {
          headers: { token: session }, cache: "no-store", redirect: "error",
          signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]),
        });
        checkResponse(response);
        if (!response.ok) throw new Error("请核对设备编号，稍后重试");
        return response.json();
      },
      async (record) => {
        const response = await fetch(new URL("/api/patrol/history", spatialOrigin), {
          method: "POST", redirect: "error", cache: "no-store",
          headers: { token: session, "Content-Type": "application/json" },
          body: JSON.stringify(record), signal: AbortSignal.timeout(15000),
        });
        checkResponse(response);
        if (!response.ok) throw new Error("未能保存巡检记录");
        return response.json();
      },
      desk.create,
    );
    function findDevices(scope, keyword = "") {
      const form = getForm("deviceFilters");
      field(form, "scope").value = scope;
      field(form, "keyword").value = keyword;
      field(form, "radius").value = "0";
      getForm("deviceCoords").reset();
      startDeviceSearch = true;
      location.hash = "devices";
    }
    root.getElementById("findGaps").onclick = () => findDevices("gap");
    root.getElementById("quickForm").onsubmit = (event) => {
      event.preventDefault();
      const term = root.getElementById("quickDevice").value.trim();
      if (!term && !inspectTask().meters) {
        root.getElementById("hint").textContent =
          "请先设置可达路线，或输入设备编号查看位置。";
        return;
      }
      // Include covered and off-map devices so a valid ID always has an explanation.
      findDevices(term ? "all" : "ready", term);
    };
    show("retryMap", false);
    show("mapWait", false);
    show("spatial", true);
    return inspectTask;
  }
  async function loadPatrol() {
    try {
      patrolReady ??= mountPatrol();
      const inspect = await patrolReady;
      if (shouldDispatch && currentPage() === "flow") {
        shouldDispatch = false;
        root.getElementById("openFleet")?.click();
      }
      return inspect;
    } catch (error) {
      patrolReady = undefined;
      note(error.message || "路网暂不可用", true);
      show("retryMap", true);
      show("mapWait", true);
      show("spatial", false);
      byId("mapWait").querySelector("h2").textContent = "巡检组件或路网文件未能加载，请确认完整解压并重启新版服务。";
    }
  }
  button("retryMap").onclick = async () => {
    const retry = button("retryMap");
    retry.disabled = true;
    note("");
    byId("mapWait").querySelector("h2").textContent = "正在加载巡检路网…";
    try {
      await loadPatrol();
    } finally {
      retry.disabled = false;
    }
  };
  const session = localStorage.getItem("TOKEN");
  const spatialReader = createSpatialReader(session, checkResponse, (isSample) => {
    if (!isSample) {
      document.getElementById("sampleNotice")?.remove();
      return;
    }
    const main = document.querySelector("#workspace > main");
    if (!main || main.querySelector("#sampleNotice")) return;
    const notice = document.createElement("div");
    notice.id = "sampleNotice";
    notice.setAttribute("role", "status");
    notice.textContent = "空间服务 8765 未连接，正在使用随包样例。区域调度和设备检索需用 start.cmd 联合启动。";
    notice.append(action("刷新重连", () => location.reload()));
    main.prepend(notice);
  });
  let isLeaving = false;
  function goToLogin() {
    if (isLeaving) return;
    isLeaving = true;
    version++;
    show("workspace", false);
    for (const modal of document.querySelectorAll("dialog[open]"))
      if (modal instanceof HTMLDialogElement) modal.close();
    window.dispatchEvent(new Event("park:session"));
    if (localStorage.getItem("TOKEN") === session)
      localStorage.removeItem("TOKEN");
    const page = new URL("./login.html", location.href);
    page.hash = currentPage();
    location.replace(page.href);
  }
  function checkResponse(response) {
    if (response.status === 401) {
      goToLogin();
      throw new Error("登录已失效，请重新登录");
    }
  }
  async function loadFrame(url) {
    const target = new URL(url, spatialOrigin);
    if (target.origin !== spatialOrigin || target.pathname !== "/api/flow")
      throw new Error("流场数据地址无效");
    return spatialReader.read(target, undefined, (samples) =>
      samples.flow(Number(target.searchParams.get("frame")), Number(target.searchParams.get("height"))),
    );
  }
  let sceneReady;
  async function loadScene(frame, point, radius) {
    const url = new URL("/api/scene", spatialOrigin);
    url.search = new URLSearchParams({ frame: String(frame), point: String(point), radius: String(radius) }).toString();
    return spatialReader.read(url, undefined, (samples) => samples.scene(frame, point, radius));
  }
  async function openScene() {
    if (isPark) {
      window.dispatchEvent(new Event("park:scene"));
      window.dispatchEvent(new Event("resize"));
      return;
    }
    const host = byId("scene");
    try {
      if (!sceneReady) {
        host.textContent = "正在加载三维园区…";
        sceneReady = import("./spatial/scene.js").then(({ mountScene }) => mountScene(host, loadScene));
      }
      await sceneReady;
    } catch (error) {
      sceneReady = undefined;
      const retry = action("重新加载三维园区", openScene);
      (host.shadowRoot ?? host).replaceChildren(retry);
      note(error.message, true);
    }
  }
  let fieldReady;
  async function loadField() {
    const status = byId("fieldWait").querySelector("h2");
    if (!fieldReady) {
      status.textContent = "正在加载流场数据…";
      show("retryField", false);
      show("fieldWait", true);
      fieldReady = import("./spatial/app.js").then(({ mountField }) =>
        mountField(byId("field"), spatialOrigin, loadFrame),
      );
    }
    try {
      await fieldReady;
      show("fieldWait", false);
    } catch {
      fieldReady = undefined;
      if (currentPage() !== "field" || isLeaving) return;
      show("field", false);
      show("fieldWait", true);
      status.textContent = "暂时无法加载流场数据";
      show("retryField", true);
    }
  }
  button("retryField").onclick = () => {
    show("field", true);
    void loadField();
  };
  function bindDeviceSearch() {
    button("backToResults").onclick = () => {
      const active = byId("deviceRows").querySelector(
        'button[aria-pressed="true"]',
      );
      if (active instanceof HTMLButtonElement) active.focus();
      else field(form, "keyword").focus();
    };
    const names = new Map([
      ["ptz-camera", "云台摄像机"],
      ["weather-station", "气象站"],
      ["fixed-gas-high", "高位气体探测器"],
      ["fixed-gas-low", "低位气体探测器"],
      ["sound-light-alarm", "声光报警器"],
      ["flame-thermal", "火焰热成像"],
      ["edge-gateway", "边缘网关"],
    ]);
    for (const name of names.values())
      byId("deviceTypes").append(new Option(name, name));
    const form = getForm("deviceFilters"),
      coords = getForm("deviceCoords"),
      plot = document.getElementById("devicePlot"),
      range = document.getElementById("deviceRange"),
      dots = document.getElementById("deviceDots");
    if (!(plot instanceof SVGSVGElement) || !range || !dots)
      throw new Error("缺少设备底图");
    const previous = button("devicePrev"),
      next = button("deviceNext"),
      status = byId("deviceStatus"),
      rows = byId("deviceRows"),
      detail = byId("deviceDetail");
    let inspectTask;
    const scope = field(form, "scope"),
      apply = button("applyGap");
    let lossRequest, pending,
      criteria,
      number = 1;
    function draw(device, selected) {
      if (device.x == null) return;
      const mark = document.createElementNS(
        "http://www.w3.org/2000/svg",
        "circle",
      );
      mark.setAttribute("cx", device.x);
      mark.setAttribute("cy", device.y);
      mark.setAttribute("r", selected ? "11" : "7");
      if (selected) {
        const halo = mark.cloneNode();
        halo.setAttribute("r", "19");
        halo.setAttribute("fill", "#ed641633");
        halo.setAttribute("stroke", "#ed6416");
        halo.setAttribute("stroke-width", "2");
        dots.append(halo);
      }
      mark.setAttribute("fill", selected ? "#ed6416" : "#087765");
      mark.setAttribute("stroke", "white");
      mark.setAttribute("stroke-width", "3");
      dots.append(mark);
    }
    // Compare the proposed detour against the current task. "lost" then means
    // currently covered sites that would fall outside the new route.
    function reviewLoss(task, item) {
      lossRequest?.abort();
      show("lossReview", Boolean(item?.lost));
      if (!item?.lost) return;
      const saved = JSON.parse(task.plans);
      const plans = JSON.stringify({ 0: saved[item.stopId], "-1": saved[0] });
      const ids = byId("lossIds"), more = button("moreLoss");
      lossRequest = new AbortController();
      const { signal } = lossRequest;
      const found = [];
      let page = 1;
      async function load() {
        more.hidden = true;
        ids.textContent = found.length ? found.join("、") : "正在核对设备…";
        try {
          const result = await queryCoverage(
            { plans, radius: task.limit, scope: "lost", page }, signal,
          );
          if (signal.aborted) return;
          if (result.lost !== item.lost || !result.devices.length)
            throw new Error("请重新核对路线");
          found.push(...result.devices.map((row) => row.id));
          ids.textContent = found.join("、");
          page++;
          more.hidden = found.length >= result.lost;
          more.textContent = "再看 " + Math.min(8, result.lost - found.length) + " 台";
        } catch {
          if (signal.aborted) return;
          ids.textContent = found.length ? found.join("、") : "名单读取失败";
          more.hidden = false;
          more.textContent = "重新查询";
        }
      }
      more.onclick = load;
      void load();
    }
    async function search(target = 1, filters = undefined) {
      if (filters) criteria = filters;
      pending?.abort();
      reviewLoss();
      const controller = new AbortController();
      pending = controller;
      previous.disabled = next.disabled = true;
      rows.replaceChildren();
      dots.replaceChildren();
      detail.textContent = "";
      show("decision", false);
      show("retryDevices", false);
      show("routeStats", false);
      show("keyPreview", false);
      show("keySite", false);
      apply.onclick = null;
      const trial = document.getElementById("trialPath");
      trial.removeAttribute("d");
      const task = inspectTask?.();
      const limit = task?.limit ?? "25";
      document
        .getElementById("existingPath")
        .setAttribute("d", task?.path(0) ?? "");
      show("keyRoute", Boolean(task?.meters));
      if (!task?.meters) scope.value = "all";
      scope.disabled = !task?.meters;
      scope.querySelector('[value="ready"]').disabled = Boolean(task?.required);
      if (task?.required && scope.value === "ready") scope.value = "gap";
      byId("taskSummary").textContent = task?.meters
        ? task.vehicle + " · 正在核对覆盖范围…"
        : "暂无可用路线，仅显示设备。请先在小车巡检中设置可达路线。";
      byId("devicePage").textContent = "";
      status.textContent = "正在查询…";
      const { x, y, radius } = criteria;
      range.setAttribute("cx", x);
      range.setAttribute("cy", y);
      range.setAttribute("r", radius);
      const cross = document.getElementById("queryCross");
      cross.setAttribute("transform", "translate(" + x + " " + y + ")");
      cross.setAttribute("visibility", radius === "0" ? "hidden" : "visible");
      byId("deviceCenter").textContent =
        radius === "0"
          ? "园区底图 · 全部位置"
          : `中心点（${x}, ${y}） · 半径 ${radius} 米`;
      try {
        const url = new URL("/api/devices", spatialOrigin);
        url.search = new URLSearchParams({
          ...criteria,
          scope: scope.value,
          plans: task?.plans ?? "{}",
          limit,
          page: String(target),
        }).toString();
        const response = await fetch(url, {
          headers: { token: session },
          redirect: "error",
          cache: "no-store",
          signal: AbortSignal.any([
            controller.signal,
            AbortSignal.timeout(15000),
          ]),
        });
        checkResponse(response);
        if (!response.ok) throw new Error("设备查询失败");
        const result = await response.json();
        if (controller.signal.aborted) return;
        if (result.total === 0) result.rows = [];
        if (task?.meters) {
          byId("taskSummary").textContent =
            task.vehicle + " · 距路线 " + limit + " 米内 · 图内 " +
            result.sites.toLocaleString("zh-CN") + " 台设备";
          byId("routeMeters").textContent =
            Math.round(task.meters).toLocaleString("zh-CN") + " 米";
          byId("routeHits").textContent = result.covered.toLocaleString("zh-CN") + " 台";
          byId("routeMissed").textContent =
            (result.sites - result.covered).toLocaleString("zh-CN") + " 台";
          byId("routeRate").textContent = result.sites
            ? (100 * result.covered / result.sites).toFixed(1) + "%"
            : "—";
          show("routeStats", true);
        }
        number = target;
        status.textContent = result.total
          ? `查询结果 · ${result.total} 台`
          : scope.value === "ready" && task?.isFull
            ? "巡检点已满，请先移除一个中途点。"
            : scope.value === "ready" && !criteria.keyword && criteria.radius === "0"
              ? "当前没有可通过新增一个路口补巡的设备。"
              : "未找到设备，请更换关键词或扩大范围";
        const pages = Math.ceil(result.total / 8);
        byId("devicePage").textContent = pages ? `${number} / ${pages}` : "";
        previous.disabled = number <= 1;
        next.disabled = number >= pages;
        function selectDevice(item, index) {
          reviewLoss(task, item);
          show("decision", true);
          show("keyPreview", Boolean(item.stopId));
          show("keySite", item.x != null);
          trial.setAttribute("d", item.stopId ? task.path(item.stopId) : "");
          apply.hidden = !item.stopId;
          const title = item.id + " · " + (names.get(item.kind) ?? item.kind);
          byId("gapTitle").textContent = title;
          const advice = byId("gapAdvice");
          show("gapMetrics", Boolean(item.stopId));
          if (item.stopId) {
            const net = item.gained - item.lost;
            advice.textContent =
              "增设 " +
              task.name(item.stopId) +
              (net ? "，覆盖设备净" + (net > 0 ? "增 " : "减 ") + Math.abs(net) + " 台"
                   : "，覆盖设备总数不变");
            byId("gapDistance").textContent =
              item.currentMeters.toFixed(1) +
              " → " +
              item.afterMeters.toFixed(1);
            byId("gapLength").textContent = "+" + Math.round(item.extraMeters);
            byId("gapGain").textContent = "+" + item.gained;
            byId("gapLoss").textContent = String(item.lost);
            byId("gapLoss").classList.toggle("hasLoss", item.lost > 0);
            apply.onclick = () => {
              if (!task.apply(item)) {
                advice.textContent = "任务已变化，请重新查询。";
                show("gapMetrics", false);
                apply.hidden = true;
                return;
              }
              apply.hidden = true;
              location.hash = "flow";
            };
          } else {
            if (item.currentMeters != null)
              byId("gapTitle").textContent +=
                " · 距路线 " + item.currentMeters.toFixed(1) + " 米";
            advice.textContent =
              item.x == null
                ? "设备位于巡检底图外，需要另行核实位置。"
                : !task?.meters
                  ? "当前路线不可用，请返回巡检调整站点或封路。"
                  : item.currentMeters <= Number(limit)
                    ? "已覆盖，无需绕行。"
                    : task.required
                      ? "返回小车巡检，在必查设备中勾选此设备后重新规划。"
                    : task.isFull
                      ? "巡检点已满，请先移除一个中途点。"
                      : "按当前路线和封路设置，新增一个路口无法覆盖。可调整任务或安排人工复核。";
          }
          dots.replaceChildren();
          for (const row of result.rows) if (row !== item) draw(row, false);
          draw(item, true);
          Array.from(rows.children).forEach((node, i) =>
            node.setAttribute("aria-pressed", String(i === index)),
          );
          detail.textContent = `${item.id} · ${names.get(item.kind) ?? item.kind} · ${item.model ?? "未关联模型"}\n安装高度 ${item.height} 米${item.x == null ? " · 底图外" : ""}\n东坐标 ${item.east.toFixed(2)} m　北坐标 ${item.north.toFixed(2)} m（EPSG:4547）`;
        }
        result.rows.forEach((item, index) => {
          const choice = document.createElement("button"),
            label = document.createElement("strong"),
            info = document.createElement("span");
          label.textContent = item.id;
          info.textContent = [
            (names.get(item.kind) ?? item.kind) +
              "\n" +
              (item.stopId
                ? "可补巡 +" + Math.round(item.extraMeters) + " 米"
                : item.currentMeters == null
                  ? ""
                  : item.currentMeters <= Number(limit)
                    ? "已覆盖"
                    : "未覆盖"),
            item.meters != null ? item.meters.toFixed(1) + " 米" : "",
            item.x == null ? "底图外" : "",
          ]
            .filter(Boolean)
            .join(" · ");
          choice.append(label, info);
          choice.classList.toggle("canVisit", Boolean(item.stopId));
          choice.onclick = () => {
            selectDevice(item, index);
            if (window.matchMedia("(max-width:850px)").matches) {
              const heading = byId("deviceCenter");
              heading.focus({ preventScroll: true });
              heading.scrollIntoView({ block: "start" });
            }
          };
          rows.append(choice);
        });
        rows.scrollTop = 0;
        if (result.rows.length) {
          const exact = result.rows.findIndex(
            (item) => item.id.toUpperCase() === criteria.keyword.toUpperCase(),
          );
          const index = exact >= 0 ? exact : 0;
          selectDevice(result.rows[index], index);
          if (exact >= 0 && window.matchMedia("(max-width:850px)").matches) {
            byId("deviceCenter").scrollIntoView({ block: "start" });
          }
        }
      } catch (error) {
        if (!controller.signal.aborted) {
          status.textContent = "暂时无法查询设备";
          byId("taskSummary").textContent = "请重试或调整查询条件。";
          show("retryDevices", true);
          button("retryDevices").onclick = () => search(target);
          console.warn("Device query failed", error.name);
        }
      }
    }
    const east = field(coords, "east"),
      south = field(coords, "south"),
      radius = field(form, "radius");
    function submit() {
      const term = field(form, "keyword").value.trim();
      const keyword =
        Array.from(names).find(([, label]) => label === term)?.[0] ?? term;
      return search(1, {
        keyword,
        radius: radius.value,
        x: east.value,
        y: south.value,
      });
    }
    function nearby() {
      if (radius.value === "0") radius.value = "50";
      return submit();
    }
    form.onsubmit = (e) => {
      e.preventDefault();
      if (radius.value === "0" && !coords.checkValidity()) coords.reset();
      if (coords.reportValidity()) submit();
    };
    form.onreset = (e) => {
      e.preventDefault();
      field(form, "keyword").value = "";
      scope.value = "all";
      radius.value = "0";
      coords.reset();
      submit();
    };
    coords.onsubmit = (e) => {
      e.preventDefault();
      nearby();
    };
    function mapPoint(e) {
      const matrix = plot.getScreenCTM();
      if (!matrix) return;
      const point = new DOMPoint(e.clientX, e.clientY).matrixTransform(
        matrix.inverse(),
      );
      if (point.x < 0 || point.x > 1000 || point.y < 0 || point.y > 540) return;
      return point;
    }
    const cursor = byId("cursorPosition");
    plot.onpointermove = (e) => {
      const point = mapPoint(e);
      cursor.textContent = point
        ? "向东 " + Math.round(point.x) + " 米　向南 " + Math.round(point.y) + " 米"
        : "点击底图查询附近设备";
    };
    plot.onpointerleave = () => {
      cursor.textContent = "点击底图查询附近设备";
    };
    plot.onclick = (e) => {
      const point = mapPoint(e);
      if (!point) return;
      east.value = String(Math.round(point.x));
      south.value = String(Math.round(point.y));
      nearby();
    };
    scope.onchange = () => form.requestSubmit();
    previous.onclick = () => search(number - 1);
    next.onclick = () => search(number + 1);
    return (inspect) => {
      inspectTask = inspect;
      if (!criteria || startDeviceSearch) {
        startDeviceSearch = false;
        submit();
      } else search();
    };
  }
  const openDevices = bindDeviceSearch();
  async function queryCoverage(params, signal, isSchedule = false) {
    const url = new URL(
      isSchedule ? "/api/patrol/schedule" : "/api/patrol/coverage",
      spatialOrigin,
    );
    url.search = new URLSearchParams(params).toString();
    return spatialReader.read(url, signal, (samples) =>
      isSchedule ? samples.schedule(params) : samples.coverage(params),
    );
  }
  function requestRoads() {
    return spatialReader.roads();
  }
  async function request(
    path,
    method = "GET",
    body = undefined,
    params = undefined,
  ) {
    const url = new URL(path, location.origin);
    if (params) url.search = new URLSearchParams(params).toString();
    const headers = new Headers();
    headers.set("token", session);
    if (body) headers.set("Content-Type", "application/json");
    const response = await fetch(url, {
      method,
      headers,
      body: body ? JSON.stringify(body) : undefined,
      cache: "no-store",
      signal: AbortSignal.timeout(15000),
    });
    checkResponse(response);
    if (!response.headers.get("content-type")?.includes("application/json"))
      throw new Error("服务暂时不可用，请稍后重试");
    const result = await response.json();
    if (!response.ok || result.code !== 200)
      throw new Error(result.message || "请求未完成");
    return result.data;
  }
  function openEditor(employee) {
    selectedId = employee?.id ?? 0;
    profile.reset();
    byId("editorTitle").textContent = employee ? "编辑员工" : "新增员工";
    if (employee)
      for (const name of [
        "employeeNo",
        "name",
        "gender",
        "age",
        "department",
        "jobDesc",
        "phone",
        "status",
      ])
        field(profile, name).value = employee[name] ?? "";
    dialog("editor").showModal();
  }
  function action(title, handler, isDanger = false) {
    const el = document.createElement("button");
    el.type = "button";
    el.textContent = title;
    el.onclick = handler;
    if (isDanger) el.className = "danger";
    return el;
  }
  function renderMessage(table, columns, message, title, handler) {
    table.replaceChildren();
    const cell = table.insertRow().insertCell();
    cell.colSpan = columns;
    cell.textContent = message;
    if (title) cell.append(action(title, handler));
  }
  async function readTable(table, columns, ticket, read, retry) {
    note("");
    table.setAttribute("aria-busy", "true");
    table.inert = true;
    try {
      return await read();
    } catch (error) {
      if (ticket !== version) return;
      renderMessage(
        table,
        columns,
        "列表读取失败，请检查连接。",
        "重试",
        retry,
      );
      throw error;
    } finally {
      if (ticket === version) {
        table.removeAttribute("aria-busy");
        table.inert = false;
      }
    }
  }
  function renderRows(employees) {
    const table = element("rows", HTMLTableSectionElement);
    table.replaceChildren();
    if (!employees.length) {
      const filtered = applied.keyword || applied.department || applied.status;
      renderMessage(
        table,
        isAdmin ? 7 : 5,
        filtered ? "没有符合筛选条件的员工。" : "还没有员工档案。",
        filtered ? "清空筛选" : isAdmin ? "新增员工" : "刷新名单",
        () =>
          filtered
            ? filters.reset()
            : isAdmin
              ? openEditor(null)
              : filters.requestSubmit(),
      );
    }
    for (const emp of employees) {
      const row = table.insertRow();
      for (const value of [
        emp.employeeNo,
        emp.name,
        emp.department,
        emp.status,
        emp.jobDesc,
      ])
        row.insertCell().textContent = value ?? "—";
      const badge = document.createElement("span");
      badge.textContent = row.cells[3].textContent;
      row.cells[3].replaceChildren(badge);
      badge.className =
        emp.status === "在岗"
          ? "active"
          : emp.status === "休假"
            ? "leave"
            : "off";
      badge.classList.add("badge");
      if (isAdmin) {
        row.insertCell().textContent = emp.phone ?? "—";
        row.insertCell().append(
          action("编辑", () => openEditor(emp)),
          action(
            "删除",
            () => {
              selectedId = emp.id;
              byId("warning").textContent =
                `将删除 ${emp.name}（工号 ${emp.employeeNo}）的员工档案，无法撤销。登录账号不受影响。`;
              dialog("confirmation").showModal();
            },
            true,
          ),
        );
      }
    }
  }
  function titleCells(table) {
    for (const cell of table.querySelectorAll("td:not([colspan])")) {
      if (!cell.childElementCount) cell.title = cell.textContent;
    }
  }
  async function loadPage(targetPage) {
    const ticket = ++version;
    const result = await readTable(
      element("rows", HTMLTableSectionElement),
      isAdmin ? 7 : 5,
      ticket,
      () =>
        request("/api/employee/page", "GET", undefined, {
          ...applied,
          page: String(targetPage),
          size: String(size),
        }),
      () => loadPage(targetPage).catch((error) => note(error.message, true)),
    );
    if (ticket !== version) return;
    const pages = Math.max(1, Math.ceil(result.counts.total / size));
    if (targetPage > pages) return loadPage(pages);
    page = targetPage;
    for (const key of ["total", "present", "onLeave", "departed"])
      byId(key).textContent = result.counts[key];
    renderRows(result.rows);
    titleCells(byId("rows"));
    byId("pagination").textContent =
      `第 ${page} / ${pages} 页 · 共 ${result.counts.total} 人`;
    button("prev").disabled = page === 1;
    button("next").disabled = page >= pages;
  }
  async function enterDirectory() {
    const user = await request("/api/auth/me");
    if (!user?.username || !user.role) throw new Error("登录信息不完整");
    isAdmin = user.role === "admin";
    const username = document.createElement("strong");
    username.textContent = user.username;
    username.title = user.username;
    const role = document.createElement("span");
    role.textContent = isAdmin ? "管理员" : "普通用户";
    byId("identity").replaceChildren(username, role);
    document
      .querySelector('[data-page="accounts"]')
      .toggleAttribute("hidden", !isAdmin);
    for (const id of ["contact", "operations"]) show(id, isAdmin);
    show("logout", true);
  }
  async function loadGroup(key, target) {
    const ticket = ++version;
    const teams = key === "teams";
    const list = await readTable(
      element(key + "Rows", HTMLTableSectionElement),
      teams ? 7 : 3,
      ticket,
      () =>
        request(
          teams ? "/api/employee/departments" : "/api/auth/accounts",
          "GET",
          undefined,
          { page: String(target) },
        ),
      () => loadGroup(key, target).catch((error) => note(error.message, true)),
    );
    if (ticket !== version) return;
    if (!list.length && target > 1) return loadGroup(key, target - 1);
    pages[key] = target;
    const body = element(key + "Rows", HTMLTableSectionElement);
    body.replaceChildren();
    if (!list.length) {
      renderMessage(
        body,
        teams ? 7 : 3,
        teams ? "暂无可统计的部门。" : "当前没有可显示的账号。",
        teams ? "查看员工" : "刷新账号",
        () => {
          if (teams) location.hash = "people";
          else navigate().catch((error) => note(error.message, true));
        },
      );
    }
    for (const item of list.slice(0, 10)) {
      const row = body.insertRow();
      if (teams) {
        for (const value of [
          item.name,
          item.total,
          item.present,
          item.onLeave,
          item.departed,
        ])
          row.insertCell().textContent = value;
        const meter = document.createElement("progress");
        meter.max = item.total;
        meter.value = item.present;
        meter.setAttribute("aria-label", "在岗占比");
        row
          .insertCell()
          .append(
            meter,
            " " + Math.round((item.present / item.total) * 100) + "%",
          );
        row.insertCell().append(
          action("查看员工", () => {
            resetSearch();
            applied.department = item.name;
            page = 1;
            location.hash = "people";
          }),
        );
      } else {
        const admin = item.role === "admin";
        for (const value of [
          item.username,
          admin ? "管理员" : "普通用户",
          admin ? "查询与维护" : "仅查询，隐藏个人信息",
        ])
          row.insertCell().textContent = value;
      }
    }
    titleCells(body);
    byId(key + "Page").textContent = "第 " + target + " 页";
    button(key + "Prev").disabled = target === 1;
    button(key + "Next").disabled = list.length <= 10;
  }
  for (const key of ["teams", "accounts"]) {
    for (const [suffix, step] of [
      ["Prev", -1],
      ["Next", 1],
    ]) {
      button(key + suffix).onclick = () =>
        loadGroup(key, pages[key] + Number(step)).catch((error) =>
          note(error.message, true),
        );
    }
  }
  const sceneView = byId("sceneView"),
    fullScene = button("fullScene");
  fullScene.onclick = async () => {
    try {
      if (document.fullscreenElement === sceneView)
        await document.exitFullscreen();
      else await sceneView.requestFullscreen();
    } catch {
      note("浏览器未能切换全屏，请检查全屏权限。", true);
    }
  };
  document.addEventListener("fullscreenchange", () => {
    fullScene.textContent =
      document.fullscreenElement === sceneView ? "退出全屏" : "全屏查看";
    window.dispatchEvent(new Event("resize"));
  });
  async function navigate() {
    const ticket = ++version;
    await enterDirectory();
    if (ticket !== version || isLeaving) return;
    let key = currentPage();
    if (location.hash !== "#" + key) history.replaceState(null, "", "#" + key);
    if (key === "accounts" && !isAdmin) {
      history.replaceState(null, "", "#people");
      key = "people";
    }
    note("");
    if (byId("pageName").textContent !== labels.get(key)) {
      document.querySelector("#workspace > main")?.scrollTo(0, 0);
    }
    show("workspace", true);
    for (const link of links) {
      if (link.getAttribute("data-page") === key)
        link.setAttribute("aria-current", "page");
      else link.removeAttribute("aria-current");
    }
    const activeLink = links.find((link) => link.hasAttribute("aria-current"));
    activeLink?.scrollIntoView({ block: "nearest", inline: "nearest" });
    document.title = labels.get(key) + " · 化工园区空间管理系统";
    byId("pageName").textContent = labels.get(key);
    show("mapView", key === "flow");
    show("sceneView", key === "scene");
    show("fullScene", key === "scene" && document.fullscreenEnabled);
    show("field", key === "field");
    show("fieldWait", false);
    show("devices", key === "devices");
    show("desk", key === "desk");

    show("business", false);
    if (key === "desk") {
      shouldDispatch = false;
      await desk.refresh();
      return;
    }
    if (key === "flow") {
      await loadPatrol();
      return;
    }
    if (key === "scene") {
      await openScene();
      return;
    }
    if (key === "devices") {
      const inspect = await loadPatrol();
      if (ticket === version) openDevices(inspect);
      return;
    }
    if (key === "field") {
      await loadField();
      return;
    }
    show("business", true);
    show("directory", key === "people");
    show("teams", key === "teams");
    show("accounts", key === "accounts");
    show("add", isAdmin && key === "people");
    show("addAccount", isAdmin && key === "accounts");
    byId("businessTitle").textContent =
      key === "teams"
        ? "部门在岗分布"
        : key === "accounts"
          ? "登录账号"
          : "员工名册";
    byId("scope").textContent =
      key === "teams"
        ? "按部门汇总员工档案，点击查看员工可核对名单。"
        : key === "accounts"
          ? "账号决定访问权限，与员工档案分开管理。"
          : isAdmin
            ? "维护人员资料、岗位和在岗状态。"
            : "只读访问，已隐藏个人联系方式、性别和年龄。";
    if (key === "people") {
      syncDepartment();
      await loadPage(page);
    } else await loadGroup(key, pages[key]);
  }
  function syncDepartment() {
    show("filterDept", !!applied.department);
    byId("filterDept").textContent = applied.department + " ×";
  }
  button("filterDept").onclick = () => {
    applied.department = "";
    syncDepartment();
    filters.requestSubmit();
  };
  function guard(operation) {
    return async (event) => {
      event.preventDefault();
      const target = event.currentTarget;
      const submit =
        target instanceof HTMLFormElement
          ? target.querySelector("button.primary,button.danger")
          : target;
      if (submit?.disabled) return;
      if (submit) {
        submit.disabled = true;
        submit.setAttribute("aria-busy", "true");
      }
      const alert = target.querySelector('[role="alert"]');
      if (alert) alert.textContent = "";
      note("");
      try {
        await operation();
      } catch (error) {
        const message =
          error instanceof Error ? error.message : "操作失败，请重试";
        if (alert && target.closest("dialog[open]"))
          alert.textContent = message;
        else note(message, true);
      } finally {
        if (submit) {
          submit.disabled = false;
          submit.removeAttribute("aria-busy");
        }
      }
    };
  }
  button("logout").onclick = guard(async () => {
    await request("/api/auth/logout", "POST");
    goToLogin();
  });
  button("add").onclick = () => openEditor(null);
  button("addAccount").onclick = () => dialog("provision").showModal();
  for (const modal of document.querySelectorAll("dialog")) {
    modal
      .querySelector("[data-close]")
      .addEventListener("click", () => modal.close());
    modal.addEventListener("click", (event) => {
      if (event.target !== modal || modal.querySelector("[aria-busy=true]"))
        return;
      const bounds = modal.getBoundingClientRect();
      if (
        event.clientX < bounds.left ||
        event.clientX > bounds.right ||
        event.clientY < bounds.top ||
        event.clientY > bounds.bottom
      )
        modal.close();
    });
    modal.onclose = () => {
      modal.querySelector("form").reset();
      modal.querySelector('[role="alert"]').textContent = "";
    };
  }
  account.onsubmit = guard(async () => {
    const { username, password } = readValues(account);
    await request("/api/auth/register", "POST", {
      username: username.trim(),
      password,
    });
    dialog("provision").close();
    await loadGroup("accounts", 1);
    note("普通账号已开通");
  });
  function employeePath() {
    if (!Number.isSafeInteger(selectedId) || selectedId <= 0)
      throw new Error("未选择有效员工");
    return new URL(
      String(selectedId),
      new URL("/api/employee/", location.origin),
    ).pathname;
  }
  async function refreshAfterWrite(targetPage) {
    try {
      await loadPage(targetPage);
    } catch (error) {
      throw new Error("修改已保存，请刷新列表。" + error.message);
    }
  }
  profile.onsubmit = guard(async () => {
    const values = readValues(profile);
    const input = Object.fromEntries(
      Object.entries(values).map(([key, value]) => [
        key,
        ["age", "gender", "employeeNo"].includes(key)
          ? Number(value)
          : value.trim(),
      ]),
    );
    const editing = selectedId > 0;
    await request(
      editing ? employeePath() : "/api/employee",
      editing ? "PUT" : "POST",
      input,
    );
    dialog("editor").close();
    if (!editing) resetSearch();
    await refreshAfterWrite(editing ? page : 1);
    note("员工档案已保存");
  });
  getForm("remove").onsubmit = guard(async () => {
    await request(employeePath(), "DELETE");
    dialog("confirmation").close();
    await refreshAfterWrite(page);
    note("员工档案已删除");
  });
  filters.onsubmit = guard(async () => {
    applied = {
      department: applied.department,
      keyword: field(filters, "keyword").value.trim(),
      status: field(filters, "status").value,
    };
    await loadPage(1);
  });
  function resetSearch() {
    applied = { keyword: "", status: "", department: "" };
    syncDepartment();
    field(filters, "keyword").value = "";
    field(filters, "status").value = "";
  }
  filters.onreset = () => {
    resetSearch();
    if (page !== 1 || byId("rows").childElementCount)
      loadPage(1).catch((error) => note(error.message, true));
  };
  button("prev").onclick = () =>
    loadPage(page - 1).catch((error) => note(error.message, true));
  button("next").onclick = () =>
    loadPage(page + 1).catch((error) => note(error.message, true));
  if (!session) {
    goToLogin();
    return;
  }
  const refreshPage = () =>
    navigate().catch((error) => {
      if (byId("workspace").hidden) goToLogin();
      else note(error.message, true);
    });
  window.addEventListener("storage", (event) => {
    if (!event.key || event.key === "TOKEN") {
      show("workspace", false);
      location.reload();
    }
  });
  window.addEventListener("pagehide", () => show("workspace", false));
  window.addEventListener("pageshow", (event) => {
    if (event.persisted) location.reload();
  });
  window.addEventListener("hashchange", refreshPage);
  let isChecking = false;
  async function revalidate() {
    if (isLeaving || isChecking || document.hidden) return;
    isChecking = true;
    try {
      await request("/api/auth/me");
    } catch {
      goToLogin();
    } finally {
      isChecking = false;
    }
  }
  document.addEventListener("visibilitychange", revalidate);
  window.setInterval(revalidate, 60000);
  refreshPage();
}
start();
