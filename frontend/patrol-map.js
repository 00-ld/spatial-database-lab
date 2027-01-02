import { positionAt } from "./routing.js";

function svg(tag, attrs, parent) {
  const element = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [key, value] of Object.entries(attrs))
    element.setAttribute(key, String(value));
  parent.append(element);
  return element;
}
const pathFor = (points) =>
  points.map(({ x, y }, i) => (i ? "L" : "M") + x + " " + y).join("");
const transform = ({ x, y }) => "translate(" + x + " " + y + ")";

export function edgeDistance(p, road) {
  let distance = Infinity;
  for (let i = 1; i < road.points.length; i++) {
    const a = road.points[i - 1],
      b = road.points[i],
      dx = b.x - a.x,
      dy = b.y - a.y;
    const ratio =
      ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1);
    const t = Math.min(1, Math.max(0, ratio));
    distance = Math.min(
      distance,
      Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy),
    );
  }
  return distance;
}

export function createPatrolMap(el, network, nameOf, pick) {
  const park = el("park"),
    roads = el("roads"),
    junctions = el("junctions"),
    pins = el("pins"),
    planned = el("planned");
  const segments = new Map();
  for (const road of network.roads.values()) {
    const line = svg("path", { d: pathFor(road.points) }, roads);
    svg("title", {}, line).textContent =
      "R" + road.id.slice(-2) + " · " + Math.round(road.lengthMeters) + " 米";
    segments.set(road.id, line);
  }
  for (const node of network.places.values()) {
    const dot = svg("circle", { cx: node.x, cy: node.y, r: 6 }, junctions);
    svg("title", {}, dot).textContent = nameOf(node.id);
  }
  // The local map unit is a metre. A round stroke is the visual distance band
  // around the polyline; counts continue to come from the exact server query.
  const band = el("routeBand"),
    toggle = el("toggleBand"),
    radius = el("radius");
  function updateBand() {
    band.setAttribute("stroke-width", String(Number(radius.value) * 2));
    const active = toggle.getAttribute("aria-pressed") === "true";
    band.setAttribute("visibility", active ? "visible" : "hidden");
    el("bandLabel").textContent = radius.value + " 米覆盖带";
    toggle.title = active ? "隐藏覆盖带" : "显示覆盖带";
  }
  toggle.onclick = () => {
    toggle.setAttribute("aria-pressed", String(toggle.getAttribute("aria-pressed") !== "true"));
    updateBand();
  };
  radius.addEventListener("change", updateBand);
  updateBand();

  function render(order, route, blocked, targets = []) {
    el("deviceMark").setAttribute("visibility", "hidden");
    for (const [id, line] of segments)
      line.classList.toggle("closed", blocked.has(id));
    planned.replaceChildren();
    pins.replaceChildren();
    toggle.disabled = !route?.meters;
    const path = route?.meters ? pathFor(route.points) : "";
    band.setAttribute("d", path);
    if (path) {
      for (const [stroke, width] of [
        ["white", 15],
        ["#1861da", 10],
      ]) {
        svg(
          "path",
          {
            d: path,
            stroke,
            "stroke-width": width,
            fill: "none",
            "stroke-linejoin": "round",
            "stroke-linecap": "round",
          },
          planned,
        );
      }
      for (let m = 52; m < route.meters - 20; m += 80) {
        const p = positionAt(route, m);
        svg(
          "path",
          {
            d: "M-4 -4L2 0L-4 4",
            transform: transform(p) + " rotate(" + p.angle + ")",
            stroke: "white",
            "stroke-width": 3,
            fill: "none",
          },
          planned,
        );
      }
    }
    order.forEach((id, i) => {
      const node = network.places.get(id),
        start = i === 0,
        end = i === order.length - 1;
      if (end && id === order[0]) return;
      const label = start
        ? order.at(-1) === id
          ? "环"
          : "起"
        : end
          ? "终"
          : i;
      const color = start ? "#08705c" : end ? "#c65522" : "#185acc";
      const pin = svg("g", { transform: transform(node) }, pins);
      const y = start ? -48 : -27;
      svg(
        "path",
        {
          d: "M-9 " + (y + 10) + "L0 -1L9 " + (y + 10),
          stroke: "white",
          "stroke-width": 2,
          fill: color,
        },
        pin,
      );
      svg(
        "circle",
        { cy: y, r: 18, fill: color, stroke: "white", "stroke-width": 3 },
        pin,
      );
      svg("text", { y: y + 6 }, pin).textContent = label;
      svg("title", {}, pin).textContent = nameOf(id);
      pin.dataset.node = id;
    });
    const marks = el("taskMarks");
    marks.replaceChildren();
    const groups = new Map();
    for (const [index, visit] of (route?.visits ?? targets).entries()) {
      const t = targets.find((item) => item.id === visit.id);
      const key = [t.x, t.y].join(",");
      if (!groups.has(key)) groups.set(key, { t, labels: [] });
      groups.get(key).labels.push(index + 1);
    }
    for (const { t, labels } of groups.values()) {
      const g = svg("g", { transform: transform(t) }, marks);
      const label = labels.length > 1 ? "×" + labels.length : String(labels[0]);
      svg("circle", { r: 14, fill: "#b6420d", stroke: "white", "stroke-width": 3 }, g);
      svg("text", { y: 5, "text-anchor": "middle", "font-size": 15, "font-weight": 700,
        fill: "#fff" }, g).textContent = label;
    }
    el("vehicle").setAttribute(
      "transform",
      transform(network.places.get(order[0])),
    );
    el("vehicle").style.display = route ? "" : "none";
  }
  function move(route, distance) {
    const p = positionAt(route, distance);
    el("vehicle").setAttribute("transform", transform(p));
    el("chassis").setAttribute("transform", "rotate(" + p.angle + ")");
  }
  let zoom = 1,
    x = -36,
    y = -40,
    drag;
  function updateScale() {
    const pixelsPerMeter = park.getScreenCTM()?.a;
    if (!pixelsPerMeter || !park.clientWidth) return;
    const length = [200, 100, 50, 20, 10, 5, 2, 1].find(
      (meters) => meters * pixelsPerMeter <= Math.min(95, park.clientWidth / 6),
    ) ?? 1;
    el("scaleRule").style.width = length * pixelsPerMeter + "px";
    el("scaleLabel").textContent = length + " 米";
  }
  new ResizeObserver(updateScale).observe(park);
  function view(scale, cx = x + 536 / zoom, cy = y + 310 / zoom) {
    zoom = Math.max(1, Math.min(6, scale));
    x = Math.min(1036 - 1072 / zoom, Math.max(-36, cx - 536 / zoom));
    y = Math.min(580 - 620 / zoom, Math.max(-40, cy - 310 / zoom));
    park.setAttribute("viewBox", [x, y, 1072 / zoom, 620 / zoom].join(" "));
    updateScale();
    el("less").disabled = zoom === 1;
    el("more").disabled = zoom === 6;
  }
  view(1);
  el("more").onclick = () => view(zoom * 1.6);
  el("less").onclick = () => view(zoom / 1.6);
  el("fit").onclick = () => view(1);
  const local = (e) =>
    new DOMPoint(e.clientX, e.clientY).matrixTransform(
      park.getScreenCTM().inverse(),
    );
  park.onwheel = (e) => {
    e.preventDefault();
    const p = local(e);
    // Keep the location under the mouse fixed while changing the scale.
    const nextZoom = Math.max(1, Math.min(6, zoom * (e.deltaY > 0 ? 0.8 : 1.25)));
    const ratio = zoom / nextZoom;
    view(
      nextZoom,
      p.x + (x + 536 / zoom - p.x) * ratio,
      p.y + (y + 310 / zoom - p.y) * ratio,
    );
  };
  park.onpointerdown = (e) => {
    if (!e.isPrimary || e.button !== 0) return;
    drag = {
      cx: e.clientX,
      cy: e.clientY,
      x,
      y,
      scale: park.getScreenCTM().a,
      node: e.target.closest("[data-node]")?.dataset.node,
    };
    park.setPointerCapture(e.pointerId);
  };
  const mapPosition = el("mapPosition");
  const positionHint = mapPosition.textContent;
  park.onpointerleave = () => { mapPosition.textContent = positionHint; };
  park.onpointermove = (e) => {
    if (!drag && e.pointerType === "mouse") {
      const p = local(e);
      mapPosition.textContent = p.x >= 0 && p.x <= 1000 && p.y >= 0 && p.y <= 540
        ? "东 " + p.x.toFixed(1) + " 米　南 " + p.y.toFixed(1) + " 米"
        : positionHint;
    }
    if (!drag || !e.isPrimary) return;
    const dx = e.clientX - drag.cx,
      dy = e.clientY - drag.cy;
    if (Math.hypot(dx, dy) > 5) drag.moved = true;
    if (drag.moved)
      view(
        zoom,
        drag.x + 536 / zoom - dx / drag.scale,
        drag.y + 310 / zoom - dy / drag.scale,
      );
  };
  park.onpointercancel = () => {
    drag = null;
  };
  park.onpointerup = (e) => {
    if (!drag || !e.isPrimary) return;
    const pointer = drag;
    drag = null;
    if (pointer.moved) return;
    const p = local(e);
    const closest = (items, metric) => {
      let best, distance = Infinity;
      for (const item of items) {
        const value = metric(item);
        if (value < distance) {
          distance = value;
          best = item;
        }
      }
      return best;
    };
    const dist = (node) => Math.hypot(node.x - p.x, node.y - p.y);
    const node = closest(network.places.values(), dist),
      road = closest(network.roads.values(), (r) => edgeDistance(p, r));
    const tolerance = Math.max(12, 18 / pointer.scale);
    pick(
      pointer.node ?? (dist(node) < tolerance ? node.id : null),
      edgeDistance(p, road) < tolerance ? road.id : null,
    );
  };
  function locate(device) {
    const marker = el("deviceMark");
    marker.setAttribute("cx", String(device.x));
    marker.setAttribute("cy", String(device.y));
    marker.setAttribute("visibility", "visible");
    view(1.8, device.x, device.y);
    park.scrollIntoView({ block: "nearest" });
  }
  return { render, move, locate };
}
