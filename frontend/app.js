/** @param {Document|ShadowRoot} root @param {string} origin */
export function mountInspection(root, origin) {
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
  function setBusy(isBusy) {
    for (const el of form.elements)
      if (el instanceof HTMLInputElement || el instanceof HTMLButtonElement)
        el.disabled = isBusy;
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
  function drawMap(edges, result, center, zoom, isOverview) {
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
    for (const point of result.points) {
      const [px, py] = project(point.x, point.y);
      const dot = shape("points", "circle", {
        cx: px,
        cy: py,
        r: isOverview ? 3 : 5.5,
        stroke: "#0a3537",
        "stroke-width": 2,
        fill: "#57ffca",
      });
      dot.addEventListener("mouseenter", () =>
        highlight(point, point.devices + " 台设备"),
      );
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
      locateDevice: (index) => {
        clearFocus();
        const d = result.nearest[index];
        highlight(d, d.device_id);
      },
      pick: (px, py) => [
        x + (px - originX) / factor,
        y - (py - originY) / factor,
      ],
    };
  }
  async function fetchJson(url) {
    const response = await fetch(url, { signal: AbortSignal.timeout(20000) });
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
      if (isBusy) return;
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
          " 米"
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
      isBusy = false;
    const status = byId("status");
    function render() {
      if (!snapshot || map.clientWidth < 1 || map.clientHeight < 1) return;
      const { result, center } = snapshot;
      view = drawMap(edges, result, center, zoom, isOverview);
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
            if (isBusy) return;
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
        if (id === searchId) matches.textContent = "查找失败，请检查空间服务。";
      }
    }
    search.onsubmit = (e) => {
      e.preventDefault();
      searchDevices(1);
    };
    function openSheet(title) {
      byId("code").hidden = true;
      byId("saved").replaceChildren();
      byId("sheet").hidden = false;
      byId("drawerTitle").textContent = title;
      byId("hint").textContent =
        "EPSG:4547　·　半径 " +
        snapshot.center.radius +
        " 米　·　" +
        (snapshot.selectedDevice?.device_id ?? "地图选点");
      drawer.showModal();
    }
    async function reportRows(current) {
      const { center, result } = current;
      const devices = [...result.checklist];
      for (let page = 2; page <= Math.ceil(result.total / 50); page++) {
        const url = new URL("/api/query", origin);
        for (const key of ["x", "y", "radius"])
          url.searchParams.set(key, String(center[key]));
        url.searchParams.set("page", String(page));
        const part = await fetchJson(url);
        devices.push(...part.checklist);
      }
      if (
        new Set(devices.map((d) => d.device_id)).size !== result.total ||
        devices.length !== result.total
      )
        throw new Error("设备清单不完整，请重新核查");
      return [
        [
          "记录类型",
          "编号",
          "关联模型",
          "监测指标",
          "安装高度（米）",
          "距离（米）",
          "圆内路长（米）",
          "核对结果",
        ],
        ...devices.map((d) => [
          "设备",
          d.device_id,
          d.model_name ?? "—",
          d.indicators ?? "—",
          d.height_m,
          d.distance_m.toFixed(3),
          "",
          "",
        ]),
        ...result.roads.map((r) => [
          "道路",
          r.edge_id,
          "",
          "",
          "",
          "",
          r.inside_m.toFixed(2),
          "",
        ]),
      ];
    }
    function downloadReport(current, rows) {
      const { x, y, radius } = current.center;
      const table = [
        [
          "检修点",
          current.selectedDevice?.device_id ?? "地图选点",
          "X",
          x,
          "Y",
          y,
          "半径（米）",
          radius,
        ],
        ...rows,
      ];
      const csv = table
        .map((row) =>
          row
            .map((value) => {
              const raw = String(value);
              const safe = /^\s*[=+@-]/.test(raw) ? "'" + raw : raw;
              return '"' + safe.replaceAll('"', '""') + '"';
            })
            .join(","),
        )
        .join("\r\n");
      const link = document.createElement("a");
      link.href = URL.createObjectURL(
        new Blob(["\ufeff", csv], { type: "text/csv;charset=utf-8" }),
      );
      link.download = "检修范围核查-" + radius + "米.csv";
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    }
    for (const id of ["list", "download"]) {
      const button = byId(id);
      button.onclick = async () => {
        if (!snapshot || isBusy) return;
        const current = snapshot;
        button.setAttribute("disabled", "");
        try {
          const rows = await reportRows(current);
          if (current !== snapshot) return;
          if (id === "download") {
            downloadReport(current, rows);
            return;
          }
          openSheet("检修范围核查清单");
          const table = document.createElement("table");
          for (const values of rows) {
            const row = table.insertRow();
            for (const v of values.slice(0, -1))
              row.insertCell().textContent = v;
          }
          const sheet = byId("sheet");
          sheet.append(table);
          if (rows.length === 1) sheet.append("没有匹配记录");
        } catch {
          status.classList.add("error");
          status.textContent = "清单生成失败，请重试。";
        } finally {
          button.removeAttribute("disabled");
        }
      };
    }
    async function executeQuery() {
      if (isBusy || !form.reportValidity()) return;
      const params = new URLSearchParams();
      for (const key of ["x", "y", "radius"]) params.set(key, field(key).value);
      const center = {
        x: field("x").valueAsNumber,
        y: field("y").valueAsNumber,
        radius: field("radius").valueAsNumber,
      };
      if (
        selectedDevice &&
        (Math.abs(center.x - selectedDevice.x) > 1e-6 ||
          Math.abs(center.y - selectedDevice.y) > 1e-6)
      )
        selectedDevice = null;
      coords.removeAttribute("open");
      isBusy = true;
      setBusy(true);
      status.classList.remove("error");
      status.textContent = "正在执行空间查询…";
      try {
        const url = new URL("/api/query", origin);
        url.search = params.toString();
        const [result, roads] = await Promise.all([
          fetchJson(url),
          edges ??
            fetchJson(new URL("/edges.geojson", origin)).then(
              (r) => r.features,
            ),
        ]);
        edges = roads;
        snapshot = { result, center, selectedDevice };
        byId("target").textContent = selectedDevice
          ? "检修点　" +
            selectedDevice.device_id +
            "　/　" +
            (selectedDevice.model_name ?? "未关联模型") +
            "　·　范围统计含中心设备"
          : "地图选点　·　按平面距离筛选监测设备，按圆形范围裁剪道路。";
        for (const key of ["list", "download"])
          byId(key).removeAttribute("disabled");
        byId("summary").textContent =
          "范围内道路共 " +
          result.roads.reduce((sum, row) => sum + row.inside_m, 0).toFixed(2) +
          " 米。仅用于资料核对。";
        records.unshift({
          selectedDevice,
          center,
          total: result.total,
          roads: result.roads.length,
        });
        if (records.length > 10) records.pop();
        changeZoom(1);
        byId("total").textContent = result.total;
        byId("locations").textContent = result.points.length;
        byId("models").textContent = result.models;
        byId("roads").textContent = result.roads.length;
        byId("radius").textContent = "半径 " + center.radius + " 米";
        showRows(
          "devices",
          result.nearest.map((d) => [
            d.device_id,
            d.model_name ?? "未关联",
            d.distance_m.toFixed(3),
          ]),
          3,
          (index) => view.locateDevice(index),
        );
        root.querySelectorAll("#devices tr[tabindex]").forEach((row, index) => {
          const entry = result.checklist[index];
          const show = () => {
            openSheet("设备资料");
            const sheet = byId("sheet");
            for (const [label, value] of [
              ["设备编号", entry.device_id],
              ["关联模型", entry.model_name],
              ["设备类型", entry.kind],
              ["监测指标", entry.indicators],
              ["安装高度", entry.height_m + " 米"],
              ["平面距离", entry.distance_m.toFixed(3) + " 米"],
            ]) {
              const item = document.createElement("p");
              item.textContent = label + "　" + (value ?? "—");
              sheet.append(item);
            }
            const centerButton = document.createElement("button");
            centerButton.textContent = "以此设备为检修点";
            centerButton.onclick = () => {
              drawer.close();
              pickPoint(entry);
            };
            sheet.append(centerButton);
          };
          row.addEventListener("click", show);
          row.addEventListener("keydown", (e) => {
            if (e instanceof KeyboardEvent && e.key === "Enter") show();
          });
        });
        showRows(
          "segments",
          result.roads.map((r) => [r.edge_id, r.inside_m.toFixed(2)]),
          2,
          (index) => view.locateRoad(index),
        );
        status.textContent = `X ${center.x}　Y ${center.y}　半径 ${center.radius} 米`;
      } catch (error) {
        status.classList.add("error");
        status.textContent =
          "核查失败，请确认空间服务已启动。保留上次结果。" + error.message;
      } finally {
        isBusy = false;
        setBusy(false);
      }
    }
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      executeQuery();
    });
    form.addEventListener("reset", () => {
      selectedDevice = null;
      keyword.value = "";
      setTimeout(executeQuery, 0);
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
      if (!view || isBusy || !(event instanceof MouseEvent)) return;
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
    executeQuery();
    return pickPoint;
  }
  return start();
}
if (document.getElementById("params"))
  mountInspection(document, location.origin);
