"use strict";
const byId = (id) => document.getElementById(id);
const form = document.querySelector("form");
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
  if (!(body instanceof HTMLTableSectionElement)) throw new Error("缺少结果表");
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
      row.onmouseenter = row.onfocus = () => onFocus(index);
      row.onmouseleave = row.onblur = () =>
        byId("focus").setAttribute("visibility", "hidden");
    }
  });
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
    if (!(toggle instanceof HTMLInputElement)) throw new Error("缺少图层开关");
    for (const id of groups)
      byId(id).setAttribute(
        "visibility",
        toggle.checked ? "visible" : "hidden",
      );
  }
}
function drawMap(edges, result, center, zoom, isOverview) {
  const isWide = matchMedia("(min-width:1001px)").matches;
  const left = isWide
    ? document.querySelector(".left").getBoundingClientRect().right + 20
    : 0;
  const right = isWide
    ? document.querySelector(".right").getBoundingClientRect().left - 20
    : map.clientWidth;
  const width = right - left,
    height = map.clientHeight;
  const originX = (left + right) / 2,
    originY = height / 2 - 18;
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
    if (hits.has(edge.properties.id)) shape("inside", "polyline", { points });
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
    locateDevice: (index) => {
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
  let snapshot, view, edges;
  let zoom = 1,
    isOverview = false,
    isBusy = false;
  const status = byId("status");
  function render() {
    if (!snapshot) return;
    const { result, center } = snapshot;
    view = drawMap(edges, result, center, zoom, isOverview);
  }
  function changeZoom(value, overview = false) {
    zoom = Math.max(0.25, Math.min(4, value));
    isOverview = overview;
    render();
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
    isBusy = true;
    setBusy(true);
    status.classList.remove("error");
    status.textContent = "正在执行空间查询…";
    try {
      const url = new URL("/api/query", location.origin);
      url.search = params.toString();
      const [result, roads] = await Promise.all([
        fetchJson(url),
        edges ?? fetchJson("/edges.geojson").then((r) => r.features),
      ]);
      edges = roads;
      snapshot = { result, center };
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
      showRows(
        "segments",
        result.roads.map((r) => [r.edge_id, r.inside_m.toFixed(2)]),
        2,
        null,
      );
      status.textContent = `X ${center.x}　Y ${center.y}　半径 ${center.radius} 米`;
    } catch (error) {
      status.classList.add("error");
      status.textContent = "查询失败，结果未更新。" + error.message;
    } finally {
      isBusy = false;
      setBusy(false);
    }
  }
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    executeQuery();
  });
  form.addEventListener("reset", () => setTimeout(executeQuery, 0));
  byId("example").onclick = () => {
    field("x").value = field("x").defaultValue;
    field("y").value = field("y").defaultValue;
    field("radius").value = "100";
    executeQuery();
  };
  byId("fit").onclick = () => changeZoom(1, true);
  byId("locate").onclick = () => changeZoom(1);
  byId("zoomIn").onclick = () => changeZoom(isOverview ? 1 : zoom * 2);
  byId("zoomOut").onclick = () => changeZoom(zoom / 2);
  for (const [key] of layers) byId(key).onchange = syncLayers;
  map.addEventListener("click", (event) => {
    if (!view || isBusy) return;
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
    field("x").value = x.toFixed(3);
    field("y").value = y.toFixed(3);
    executeQuery();
  });
  new ResizeObserver(render).observe(map);
  syncLayers();
  executeQuery();
}
start();
