// Every surface uses the same complete, server-keyed result. Do not round to group.
export function inspectionGroups(result) {
  const groups = new Map();
  for (const point of result.points) {
    if (!point.group_id || groups.has(point.group_id))
      throw new Error("坐标组标识重复或缺失");
    groups.set(point.group_id, { ...point, rows: [] });
  }
  const seen = new Set();
  const ordered = new Set();
  for (const device of result.checklist) {
    const group = groups.get(device.group_id);
    if (
      !group ||
      !device.device_id ||
      seen.has(device.device_id) ||
      device.x !== group.x ||
      device.y !== group.y
    )
      throw new Error("设备清单和地图坐标组不一致");
    seen.add(device.device_id);
    group.rows.push(device);
    ordered.add(group);
  }
  if (
    seen.size !== result.total ||
    ordered.size !== groups.size ||
    [...groups.values()].some((group) => group.rows.length !== group.devices)
  )
    throw new Error("设备清单不完整");
  return [...ordered].map((group, i) => ({
    ...group,
    label: "坐标组 " + (i + 1),
  }));
}

export function inspectionCsv({ center, groups, selectedDevice }) {
  const rows = [
    [
      "核查中心",
      selectedDevice?.device_id ?? "地图选点",
      "中心 X",
      center.x,
      "中心 Y",
      center.y,
      "半径（米）",
      center.radius,
      "坐标系",
      "EPSG:4547",
    ],
    ["分组说明", "按平面坐标分组；现场位置待核对"],
    [
      "坐标组",
      "组标识",
      "设备 X（米）",
      "设备 Y（米）",
      "设备编号",
      "关联模型",
      "监测指标",
      "安装高度（米）",
      "平面距离（米）",
      "核对结果",
      "备注",
    ],
    ...groups.flatMap((group) =>
      group.rows.map((device) => [
        group.label,
        group.group_id,
        device.x,
        device.y,
        device.device_id,
        device.model_name ?? "",
        device.indicators ?? "",
        device.height_m ?? "",
        device.distance_m.toFixed(3),
        "",
        "",
      ]),
    ),
  ];
  return (
    "\ufeff" +
    rows
      .map((row) =>
        row
          .map((value) => {
            const raw = String(value);
            const safe = /^[\s\uFEFF]*[=+@-]/.test(raw) ? "'" + raw : raw;
            return '"' + safe.replaceAll('"', '""') + '"';
          })
          .join(","),
      )
      .join("\r\n")
  );
}

/** @param {Document|ShadowRoot} root @param {string} origin */
export function mountInspection(root, origin, initialPoint = null) {
  const byId = (id) => root.getElementById(id);
  const form = /** @type {HTMLFormElement} */ (
    root.querySelector("form#params")
  );
  const map = byId("map");
  function field(name) {
    const input = form.elements.namedItem(name);
    if (!(input instanceof HTMLInputElement)) throw new Error("找不到查询参数");
    return input;
  }
  const layers = [
    ["showBase", "park"],
    ["showLines", "lines", "inside"],
    ["showPoints", "points"],
  ];
  // 竞赛版模型原点 (457527.93, 3854574.9)，底图向西延伸 80 米、向北延伸 420 米。
  const park = Object.freeze({
    west: 457447.93,
    north: 3854994.9,
    width: 1000,
    height: 540,
  });

  function showRows(id, rows, columnCount, onFocus) {
    const body = byId(id);
    if (!(body instanceof HTMLTableSectionElement))
      throw new Error("缺少结果表");
    body.replaceChildren();
    if (!rows.length) {
      const cell = body.insertRow().insertCell();
      cell.colSpan = columnCount;
      cell.textContent = "范围内没有匹配记录";
    }
    rows.forEach((values, index) => {
      const row = body.insertRow();
      for (const value of values) row.insertCell().textContent = value;
      if (onFocus) {
        row.tabIndex = 0;
        row.onclick = row.onmouseenter = row.onfocus = () => onFocus(index);
        row.onkeydown = (event) => {
          if (event.key === "Enter") onFocus(index);
        };
        row.onmouseleave = row.onblur = () => clearFocus();
      }
    });
  }
  function clearFocus() {
    byId("focus").setAttribute("visibility", "hidden");
    root
      .querySelectorAll(".highlight")
      .forEach((item) => item.classList.remove("highlight"));
  }
  function setAttrs(shape, attributes) {
    for (const [key, value] of Object.entries(attributes))
      shape.setAttribute(key, String(value));
  }
  function shape(parent, name, attributes) {
    const el = document.createElementNS("http://www.w3.org/2000/svg", name);
    setAttrs(el, attributes);
    byId(parent).append(el);
    return el;
  }
  function syncLayers() {
    for (const [checkbox, ...groups] of layers) {
      const toggle = byId(checkbox);
      if (!(toggle instanceof HTMLInputElement))
        throw new Error("缺少图层开关");
      for (const id of groups)
        byId(id).setAttribute(
          "visibility",
          toggle.checked ? "visible" : "hidden",
        );
    }
  }
  function drawMap(edges, result, groups, center, zoom, isOverview, onGroup) {
    const left = 0,
      right = map.clientWidth;
    const width = right - left,
      height = map.clientHeight;
    const originX = (left + right) / 2,
      originY = height / 2;
    const x = isOverview ? park.west + park.width / 2 : center.x;
    const y = isOverview ? park.north - park.height / 2 : center.y;
    const factor = isOverview
      ? Math.min(width / 1050, (height - 156) / 560)
      : (zoom * Math.min(width - 44, height - 170)) /
        Math.max(2.3 * center.radius, 150);
    const project = (px, py) => [
      originX + (px - x) * factor,
      originY - (py - y) * factor,
    ];
    const [bx, by] = project(park.west, park.north);
    setAttrs(byId("park"), {
      x: bx,
      y: by,
      width: park.width * factor,
      height: park.height * factor,
    });
    const [cx, cy] = project(center.x, center.y);
    for (const id of ["zone", "cut"])
      setAttrs(byId(id), { cx, cy, r: center.radius * factor });
    byId("pin").setAttribute("transform", `translate(${cx} ${cy})`);
    const hits = new Set(result.roads.map((r) => r.edge_id));
    for (const id of ["lines", "inside", "points"]) byId(id).replaceChildren();
    for (const edge of edges) {
      const points = edge.geometry.coordinates
        .map(([px, py]) => project(px, py).join(","))
        .join(" ");
      shape("lines", "polyline", { points });
      if (hits.has(edge.properties.id))
        shape("inside", "polyline", {
          points,
          id: "road-" + edge.properties.id,
        });
    }
    const highlight = (point, label) => {
      const [u, v] = project(point.x, point.y);
      setAttrs(byId("focus"), {
        visibility: "visible",
        transform: `translate(${u} ${v})`,
      });
      byId("tip").textContent = label;
    };
    for (const point of groups) {
      const [px, py] = project(point.x, point.y);
      const dot = shape("points", "circle", {
        cx: px,
        cy: py,
        r: isOverview ? 3 : 5.5,
        stroke: "#143f32",
        "stroke-width": 2,
        fill: "#a3f3cb",
        tabindex: "0",
        role: "button",
        "data-group-id": point.group_id,
        "aria-label": point.label + "，" + point.devices + " 台设备",
      });
      dot.addEventListener("mouseenter", () =>
        highlight(point, point.devices + " 台设备"),
      );
      dot.addEventListener("click", (event) => {
        event.stopPropagation();
        onGroup(point.group_id);
      });
      dot.addEventListener("keydown", (event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          onGroup(point.group_id);
        }
      });
      dot.addEventListener("mouseleave", () =>
        byId("focus").setAttribute("visibility", "hidden"),
      );
    }
    byId("focus").setAttribute("visibility", "hidden");
    const meters = Math.pow(2, Math.floor(Math.log2(86 / factor)));
    byId("scale").textContent = meters + " 米";
    byId("scale").style.width = meters * factor + "px";
    byId("fit").setAttribute("aria-pressed", String(isOverview));
    byId("zoomIn").toggleAttribute("disabled", !isOverview && zoom >= 4);
    byId("zoomOut").toggleAttribute("disabled", isOverview || zoom <= 0.25);
    return {
      locateRoad: (index) => {
        clearFocus();
        byId("road-" + result.roads[index].edge_id)?.classList.add("highlight");
      },
      locateGroup: (group) =>
        highlight(group, group.label + " · " + group.devices + " 台设备"),
      pick: (px, py) => [
        x + (px - originX) / factor,
        y - (py - originY) / factor,
      ],
    };
  }
  async function fetchJson(url, signal) {
    const timeout = AbortSignal.timeout(20000);
    const response = await fetch(url, {
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
    if (!response.ok)
      throw new Error(
        response.status === 400
          ? "参数越界或小数超过六位"
          : "请求失败 " + response.status,
      );
    return response.json();
  }
  function start() {
    let snapshot,
      view,
      edges,
      selectedDevice = null;
    const records = [];
    const pickPoint = (point) => {
      selectedDevice = point.device_id ? point : null;
      keyword.value = selectedDevice?.device_id ?? "";
      field("x").value = point.x.toFixed(6);
      field("y").value = point.y.toFixed(6);
      executeQuery();
    };
    const panel = byId("drawer");
    const coords = byId("coords");
    if (
      !(panel instanceof HTMLDialogElement) ||
      !(coords instanceof HTMLDetailsElement)
    )
      throw new Error("查询面板缺失");
    const drawer = panel;
    drawer.addEventListener("click", (event) => {
      if (event.target !== drawer) return;
      const bounds = drawer.getBoundingClientRect();
      if (
        event.clientX < bounds.left ||
        event.clientX > bounds.right ||
        event.clientY < bounds.top ||
        event.clientY > bounds.bottom
      )
        drawer.close();
    });
    const initial = new URLSearchParams(location.search);
    if (initial.has("x") || initial.has("y")) {
      for (const name of ["x", "y"])
        field(name).value = initial.get(name) ?? "";
      if (!form.checkValidity()) coords.open = true;
    }
    drawer.addEventListener("close", () => {
      byId("sheet").hidden = true;
      byId("sheet").replaceChildren();
    });
    byId("close").onclick = () => drawer.close();
    byId("sql").onclick = async () => {
      byId("code").hidden = false;
      byId("drawerTitle").textContent = "空间查询 SQL";
      byId("saved").replaceChildren();
      byId("hint").textContent = snapshot
        ? "当前结果参数 · X " +
          snapshot.center.x +
          "　Y " +
          snapshot.center.y +
          "　半径 " +
          snapshot.center.radius +
          " 米　·　相交模型外接矩形 " +
          snapshot.result.models +
          " 个（实验指标）"
        : "尚无成功的查询";
      byId("code").textContent = "正在读取 SQL…";
      drawer.showModal();
      try {
        const response = await fetch(new URL("/query.sql", origin), {
          signal: AbortSignal.timeout(8000),
        });
        if (!response.ok) throw new Error("SQL 文件读取失败");
        const sql = await response.text();
        if (!byId("code").hidden) byId("code").textContent = sql;
      } catch (error) {
        byId("code").textContent = error.message;
      }
    };
    byId("history").onclick = () => {
      byId("drawerTitle").textContent = "查询记录";
      byId("code").hidden = true;
      byId("hint").textContent = records.length
        ? "仅保留本次打开页面后的最近 10 次成功查询。选择一条重新执行。"
        : "还没有成功的查询。";
      byId("saved").replaceChildren();
      for (const record of records) {
        const item = document.createElement("button");
        const { center, total, roads } = record;
        item.textContent =
          "半径 " +
          center.radius +
          " 米　·　" +
          total +
          " 台设备　·　" +
          roads +
          " 条路段　　X " +
          center.x +
          "　Y " +
          center.y;
        item.onclick = () => {
          for (const key of ["x", "y", "radius"])
            field(key).value = String(center[key]);
          drawer.close();
          selectedDevice = record.selectedDevice;
          keyword.value = selectedDevice?.device_id ?? "";
          executeQuery();
        };
        byId("saved").append(item);
      }
      drawer.showModal();
    };
    for (const [id, isDevices] of [
      ["tabDevices", true],
      ["tabRoads", false],
    ]) {
      byId(id).onclick = () => {
        byId("deviceList").hidden = !isDevices;
        byId("roadList").hidden = !!isDevices;
        byId("tabDevices").setAttribute("aria-pressed", String(isDevices));
        byId("tabRoads").setAttribute("aria-pressed", String(!isDevices));
        clearFocus();
      };
    }
    form.addEventListener(
      "invalid",
      (e) => {
        if (e.target instanceof Node && coords.contains(e.target))
          coords.open = true;
      },
      true,
    );
    root.addEventListener("click", (e) => {
      if (e.target instanceof Node && !coords.contains(e.target))
        coords.removeAttribute("open");
    });
    let zoom = 1,
      isOverview = false,
      requestId = 0,
      pending,
      current = false;
    const status = byId("status");
    function render() {
      if (!snapshot || map.clientWidth < 1 || map.clientHeight < 1) return;
      const { result, groups, center } = snapshot;
      view = drawMap(
        edges,
        result,
        groups,
        center,
        zoom,
        isOverview,
        openGroup,
      );
    }
    function changeZoom(value, overview = false) {
      zoom = Math.max(0.25, Math.min(4, value));
      isOverview = overview;
      render();
    }
    const matches = byId("matches");
    const search = root.querySelector("#search");
    const searchField = byId("keyword");
    if (
      !(searchField instanceof HTMLInputElement) ||
      !(search instanceof HTMLFormElement)
    )
      throw new Error("设备搜索不可用");
    const keyword = searchField;
    const layerMenu = byId("layerMenu");
    root.addEventListener("click", (event) => {
      if (event.target instanceof Node && !layerMenu.contains(event.target))
        layerMenu.removeAttribute("open");
    });
    root.addEventListener("keydown", (event) => {
      if (!(event instanceof KeyboardEvent) || drawer.open) return;
      if (event.key === "Escape") {
        if (!matches.hidden) {
          closeMatches();
          keyword.focus();
        }
        for (const popover of [coords, layerMenu]) {
          if (!popover.hasAttribute("open")) continue;
          popover.removeAttribute("open");
          popover.querySelector("summary").focus();
        }
      }
      if (matches.hidden || !(event.target instanceof HTMLElement)) return;
      if (event.target !== keyword && !matches.contains(event.target)) return;
      const options = Array.from(matches.querySelectorAll("button"));
      if (!options.length || !["ArrowDown", "ArrowUp"].includes(event.key))
        return;
      event.preventDefault();
      const index = options.findIndex((option) => option === event.target);
      const next = index + (event.key === "ArrowDown" ? 1 : -1);
      if (next < 0) keyword.focus();
      else options[Math.min(next, options.length - 1)].focus();
    });
    let searchId = 0;
    function closeMatches() {
      matches.hidden = true;
      searchId++;
    }
    root.addEventListener("click", (e) => {
      if (e.target instanceof Element && !e.target.closest(".lookup"))
        closeMatches();
    });
    keyword.addEventListener("input", closeMatches);
    keyword.addEventListener("keydown", (e) => {
      if (e.key === "Escape") closeMatches();
    });
    async function searchDevices(page) {
      const text = keyword.value.trim();
      const id = ++searchId;
      matches.hidden = false;
      if (!text) {
        matches.textContent = "请输入设备编号或模型名";
        return;
      }
      const url = new URL("/api/devices", origin);
      url.searchParams.set("keyword", text);
      url.searchParams.set("page", String(page));
      matches.textContent = "正在检索…";
      try {
        const found = await fetchJson(url);
        if (id !== searchId) return;
        matches.textContent = found.length
          ? ""
          : page === 1
            ? "未找到匹配设备，请换一个编号。"
            : "没有更多设备";
        for (const row of found) {
          const item = document.createElement("button");
          item.textContent = [
            row.device_id,
            row.model_name ?? "未关联",
            row.kind,
          ].join("　·　");
          item.onclick = () => {
            closeMatches();
            keyword.value = row.device_id;
            pickPoint(row);
          };
          matches.append(item);
        }
        for (const n of [page - 1, page + 1]) {
          if (n < 1 || (n > page && found.length < 12)) continue;
          const item = document.createElement("button");
          item.textContent = n < page ? "上一页" : "下一页";
          item.onclick = () => searchDevices(n);
          matches.append(item);
        }
      } catch {
        if (id !== searchId) return;
        const retry = document.createElement("button");
        retry.textContent = "设备查找失败，点击重试";
        retry.onclick = () => searchDevices(page);
        matches.replaceChildren(retry);
      }
    }
    search.onsubmit = (e) => {
      e.preventDefault();
      searchDevices(1);
    };
    function showQueryState(state, message = "") {
      const loading = state === "loading";
      const notice = byId("queryState");
      byId("query").setAttribute("aria-busy", String(loading));
      byId("query").toggleAttribute("disabled", loading);
      byId("skeleton").hidden = !loading;
      notice.hidden = !message;
      notice.classList.toggle("error", state === "error");
      byId("feedback").textContent = message;
    }
    byId("retryQuery").onclick = () => executeQuery();
    byId("skipMap").onclick = () => byId("panelTitle").focus();
    function invalidateActions(message) {
      current = false;
      for (const key of ["list", "download"])
        byId(key).toggleAttribute("disabled", true);
      byId("deviceList").inert = true;
      byId("roadList").inert = true;
      if (message) status.textContent = message;
    }
    function markEdited() {
      requestId++;
      pending?.abort();
      pending = undefined;
      status.classList.remove("error");
      showQueryState("edited", "参数已修改，请重新核查后导出。");
      invalidateActions("参数已修改，结果未更新。请重新核查。");
    }
    function openGroup(id) {
      if (!current) return;
      const group = snapshot.groups.find((entry) => entry.group_id === id);
      const panel = groupNodes.get(id);
      if (!group || !panel) return;
      byId("tabDevices").click();
      panel.open = true;
      panel.querySelector("summary").focus();
      panel.scrollIntoView({ block: "nearest" });
      view?.locateGroup(group);
    }
    const groupNodes = new Map();
    function renderGroups(groups) {
      const list = byId("devices");
      list.replaceChildren();
      groupNodes.clear();
      for (const group of groups) {
        const item = document.createElement("details");
        item.className = "inspection-group";
        item.dataset.groupId = group.group_id;
        groupNodes.set(group.group_id, item);
        const summary = document.createElement("summary");
        item.open = group === groups[0];
        const count = document.createElement("span");
        count.textContent = group.devices + " 台设备";
        summary.append(group.label, count);
        const coordinates = document.createElement("small");
        coordinates.textContent = "X " + group.x + "，Y " + group.y;
        summary.append(coordinates);
        summary.addEventListener("focus", () => view?.locateGroup(group));
        item.append(summary);
        for (const entry of group.rows) {
          const row = document.createElement("div");
          row.className = "inspection-device";
          row.dataset.deviceId = entry.device_id;
          const title = document.createElement("strong");
          title.textContent = entry.device_id;
          const description = document.createElement("p");
          description.textContent =
            (entry.model_name ?? "未关联模型") +
            " · 高度 " +
            (entry.height_m ?? "—") +
            " 米 · 平面距离 " +
            entry.distance_m.toFixed(3) +
            " 米";
          const indicators = document.createElement("p");
          indicators.textContent =
            "监测指标：" + (entry.indicators ?? "未记录");
          const centerButton = document.createElement("button");
          centerButton.type = "button";
          centerButton.textContent = "设为中心";
          centerButton.setAttribute(
            "aria-label",
            "以 " + entry.device_id + " 为核查中心",
          );
          centerButton.onclick = () => pickPoint(entry);
          row.append(title, description, indicators, centerButton);
          item.append(row);
        }
        list.append(item);
      }
      byId("empty").hidden = groups.length !== 0;
      byId("deviceList").scrollTop = 0;
    }
    byId("list").onclick = () => {
      if (!current) return;
      byId("tabDevices").click();
      if (snapshot.groups.length) openGroup(snapshot.groups[0].group_id);
      else byId("deviceList").focus();
    };
    let toastTimer;
    byId("download").onclick = () => {
      if (!current) return;
      const { radius } = snapshot.center;
      const link = document.createElement("a");
      link.href = URL.createObjectURL(
        new Blob([inspectionCsv(snapshot)], { type: "text/csv;charset=utf-8" }),
      );
      link.download = "设备点位核对-" + radius + "米.csv";
      link.click();
      const toast = byId("toast");
      toast.textContent =
        "已生成 " + snapshot.result.total + " 台设备的核对清单";
      window.clearTimeout(toastTimer);
      toastTimer = window.setTimeout(() => {
        toast.textContent = "";
      }, 2800);
      window.setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    };

    async function executeQuery() {
      if (!form.reportValidity()) {
        markEdited();
        return;
      }
      const id = ++requestId;
      pending?.abort();
      const controller = new AbortController();
      pending = controller;
      const params = new URLSearchParams({ mode: "inspection" });
      for (const key of ["x", "y", "radius"]) params.set(key, field(key).value);
      const center = {
        x: field("x").valueAsNumber,
        y: field("y").valueAsNumber,
        radius: field("radius").valueAsNumber,
      };
      if (
        selectedDevice &&
        (center.x !== Number(selectedDevice.x.toFixed(6)) ||
          center.y !== Number(selectedDevice.y.toFixed(6)))
      )
        selectedDevice = null;
      const queriedDevice = selectedDevice;
      coords.removeAttribute("open");
      status.classList.remove("error");
      showQueryState("loading");
      invalidateActions("正在执行空间查询…");
      try {
        const url = new URL("/api/query", origin);
        url.search = params.toString();
        const [result, roads] = await Promise.all([
          fetchJson(url, controller.signal),
          edges ??
            fetchJson(
              new URL("/edges.geojson", origin),
              controller.signal,
            ).then((r) => r.features),
        ]);
        if (id !== requestId) return;
        const groups = inspectionGroups(result);
        edges = roads;
        snapshot = { result, groups, center, selectedDevice: queriedDevice };
        byId("target").textContent = queriedDevice
          ? "中心设备  " +
            queriedDevice.device_id +
            "  /  " +
            (queriedDevice.model_name ?? "未关联模型") +
            "  ·  含中心设备"
          : "搜索设备或在地图选点，按平面距离筛选附近设备。";
        byId("summary").textContent =
          result.total + " 台设备  ·  " + groups.length + " 个坐标组";
        records.unshift({
          selectedDevice: queriedDevice,
          center,
          total: result.total,
          roads: result.roads.length,
        });
        if (records.length > 10) records.pop();
        renderGroups(groups);
        changeZoom(1);
        byId("radius").textContent = "半径 " + center.radius + " 米";
        byId("roads").textContent =
          "范围内道路共 " +
          result.roads.reduce((sum, row) => sum + row.inside_m, 0).toFixed(2) +
          " 米，仅作地图参考。";
        showRows(
          "segments",
          result.roads.map((r) => [r.edge_id, r.inside_m.toFixed(2)]),
          2,
          (index) => view?.locateRoad(index),
        );
        current = true;
        showQueryState("ready");
        byId("deviceList").inert = false;
        byId("roadList").inert = false;
        for (const key of ["list", "download"])
          byId(key).toggleAttribute("disabled", false);
        status.textContent = `X ${center.x}　Y ${center.y}　半径 ${center.radius} 米`;
      } catch (error) {
        if (id !== requestId) return;
        status.classList.add("error");
        const reason =
          "核查失败，" +
          (error.name === "TimeoutError"
            ? "请求超时，请重试。"
            : error instanceof TypeError
              ? "无法连接空间服务，请检查服务后重试。"
              : error.message);
        showQueryState("error", reason);
        invalidateActions(snapshot ? "上次图示仅供参考，不能导出。" : reason);
      } finally {
        if (id === requestId) pending = undefined;
      }
    }
    form.addEventListener("input", markEdited);
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      executeQuery();
    });
    form.addEventListener("reset", () => {
      selectedDevice = null;
      keyword.value = "";
      markEdited();
      const id = requestId;
      setTimeout(() => {
        if (requestId === id) executeQuery();
      }, 0);
    });
    byId("example").onclick = () => {
      field("radius").value = "100";
      executeQuery();
    };
    byId("fit").onclick = () => changeZoom(1, true);
    byId("locate").onclick = () => changeZoom(1);
    byId("zoomIn").onclick = () => changeZoom(isOverview ? 1 : zoom * 2);
    byId("zoomOut").onclick = () => changeZoom(zoom / 2);
    for (const [key] of layers) byId(key).onchange = syncLayers;
    map.addEventListener("click", (event) => {
      if (!view || !(event instanceof MouseEvent)) return;
      const rect = map.getBoundingClientRect();
      const [x, y] = view.pick(
        event.clientX - rect.left,
        event.clientY - rect.top,
      );
      if (x < 456000 || x > 459000 || y < 3853000 || y > 3856000) {
        status.classList.add("error");
        status.textContent = "选点超出查询范围，已保留当前结果。";
        return;
      }
      selectedDevice = null;
      keyword.value = "";
      field("x").value = x.toFixed(3);
      field("y").value = y.toFixed(3);
      executeQuery();
    });
    new ResizeObserver(render).observe(map);
    syncLayers();
    if (initialPoint) pickPoint(initialPoint);
    else executeQuery();
    return pickPoint;
  }
  return start();
}
if (typeof document !== "undefined" && document.getElementById("params"))
  mountInspection(document, location.origin);
