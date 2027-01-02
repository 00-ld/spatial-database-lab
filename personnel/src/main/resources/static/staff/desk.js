// Persist a checked manifest, never a coverage estimate or an in-flight route preview.
export function buildOrder(plan, id, title) {
  if (!plan.complete || !plan.assigned || plan.total !== plan.assigned)
    throw new Error("请先为所有设备分车");
  const roads = {};
  const visits = [];
  for (const route of plan.routes) {
    if (!route.visits.length) continue;
    roads[route.id] = [
      ...new Set(route.legs.flatMap((leg) => leg.roads.map((road) => Number(road.slice(2))))),
    ];
    for (const visit of route.visits)
      visits.push({
        vehicle: route.id,
        road: visit.road,
        device: visit.id,
        completed: visit.completed === true,
      });
  }
  if (visits.length !== plan.total) throw new Error("工单设备数量与调度结果不符");
  return { id, title, roads, visits };
}

const colors = { "01": "#1261cb", "02": "#007654", "03": "#823eb8", "04": "#b95700" };
const states = { pending: "待检查", issue: "待复核", done: "正常", resolved: "已复核" };
const stamp = (date) => date.slice(5, 16).replace("T", " ");
const endpoint = "/api/inspections";

function node(tag, text) {
  const item = document.createElement(tag);
  item.textContent = text;
  return item;
}
function button(label, action, selected = undefined) {
  const item = node("button", label);
  item.onclick = action;
  if (selected !== undefined) item.setAttribute("aria-pressed", String(selected));
  return item;
}
function shape(tag, attrs) {
  const element = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [key, value] of Object.entries(attrs)) element.setAttribute(key, String(value));
  return element;
}
function routeShapes(edges, roads, vehicle) {
  const lines = [];
  function draw(edge, color, width) {
    const points = edge.points.map(({ x, y }) => [x, y].join(",")).join(" ");
    lines.push(shape("polyline", { points, stroke: color, "stroke-width": width }));
  }
  for (const edge of edges) draw(edge, "#ffffffb8", 5);
  if (!roads) {
    for (const edge of edges) draw(edge, "#166d68", 2.8);
  } else {
    for (const [car, ids] of Object.entries(roads)) {
      if (vehicle && vehicle !== car) continue;
      for (const edge of edges) if (ids.includes(Number(edge.id.slice(2)))) draw(edge, colors[car], 5);
    }
  }
  return lines;
}

/** @param {<T extends Element>(id: string, kind: {new(): T}) => T} element */
export function mountDesk(element, request, note, isAdmin, dispatch) {
  const el = (id) => element(id, HTMLElement);
  const control = (id) => element(id, HTMLButtonElement);
  const filter = element("orderFilter", HTMLSelectElement);
  const search = element("stopSearch", HTMLInputElement);
  const modal = element("stopDialog", HTMLDialogElement);
  const notes = element("reportNote", HTMLTextAreaElement);
  const submit = control("reportSubmit"),
    prev = control("stopPrev"),
    next = control("stopNext");
  const back = control("olderPrev"),
    more = control("olderNext");
  const pageSize = 8;
  let orders = [],
    stops = [],
    edges = [],
    current,
    ticket = 0,
    page = 1,
    orderPage = 1;
  let vehicle = "",
    state = "",
    selectedId = "";

  function reset() {
    page = 1;
    vehicle = state = search.value = "";
  }
  async function create(plan, id, title) {
    selectedId = await request(endpoint, "POST", buildOrder(plan, id, title));
    orderPage = 1;
    filter.value = "";
    reset();
  }
  function showReport(stop, action) {
    const isReview = action === "resolve",
      isNormal = action === "done";
    const title = isReview ? "复核异常" : isNormal ? "确认正常" : "登记异常";
    el("stopTitle").textContent = title + " · " + stop.device;
    el("stopHint").textContent = isReview
      ? "异常记录　" + stop.finding
      : isNormal
        ? "请确认已完成现场检查。登记后将保留当前账号和时间。"
        : "保存后由管理员复核。";
    notes.hidden = el("reportLabel").hidden = isNormal;
    notes.required = !isNormal;
    notes.value = "";
    el("reportLabel").textContent = isReview ? "处置及复核结果" : "异常情况";
    submit.textContent = title;
    const id = current.id;
    const cancel = modal.querySelector("button[data-close]");
    modal.oncancel = (event) => {
      if (submit.disabled) event.preventDefault();
    };
    el("reportForm").onsubmit = async (event) => {
      event.preventDefault();
      if (submit.disabled) return;
      const message = notes.value.trim();
      if (!isNormal && !message) {
        el("reportError").textContent = "请填写具体情况";
        return;
      }
      submit.disabled = true;
      cancel.setAttribute("disabled", "");
      submit.setAttribute("aria-busy", "true");
      try {
        await request(isReview ? "/api/inspections/resolve" : "/api/inspections/check", "POST", {
          id,
          device: stop.device,
          action,
          note: message,
        });
        modal.close();
        note("已保存 " + stop.device + " 的检查记录");
        await refresh();
      } catch (error) {
        el("reportError").textContent = error.message;
      } finally {
        submit.disabled = false;
        cancel.removeAttribute("disabled");
        submit.removeAttribute("aria-busy");
      }
    };
    modal.showModal();
  }
  function locate(stop) {
    const mark = shape("circle", {
      cx: stop.x,
      cy: stop.y,
      r: 15,
      fill: "none",
      stroke: "#0f2133",
      "stroke-width": 4,
    });
    const x = Math.min(913, Math.max(87, stop.x)),
      y = stop.y < 60 ? stop.y + 43 : stop.y - 30;
    const label = shape("text", { x, y, "text-anchor": "middle", fill: "#fff", "font-size": 17 });
    label.textContent = stop.device;
    element("shiftFocus", SVGGElement).replaceChildren(
      mark,
      shape("rect", { x: x - 86, y: y - 22, rx: 5, width: 172, height: 30, fill: "#152f36" }),
      label,
    );
    element("shiftMap", SVGSVGElement).scrollIntoView({ block: "nearest" });
  }
  function row(stop) {
    const tr = document.createElement("tr");
    const name = document.createElement("td");
    const link = button(stop.device, () => locate(stop));
    link.title = "地图定位";
    name.append(link);
    const status = node("td", states[stop.state]);
    status.className = stop.state;
    const log = document.createElement("td");
    if (stop.checkedAt)
      log.append(node("div", [stop.checkedBy, stamp(stop.checkedAt), stop.finding].join("　")));
    if (stop.resolvedAt)
      log.append(node("div", [stop.resolvedBy, stamp(stop.resolvedAt), stop.resolution].join("　")));
    if (!stop.checkedAt) log.textContent = "—";
    const actions = document.createElement("td");
    if (stop.state === "pending") {
      actions.append(
        button("正常", () => showReport(stop, "done")),
        button("异常", () => showReport(stop, "issue")),
      );
    } else if (stop.state === "issue") {
      actions.append(isAdmin() ? button("复核", () => showReport(stop, "resolve")) : "待管理员复核");
    } else actions.textContent = "已完成";
    tr.append(
      name,
      node("td", stop.vehicle + " 号车 / R" + String(stop.road).padStart(2, "0")),
      status,
      log,
      actions,
    );
    return tr;
  }
  function renderStops() {
    const cars = el("vehicleChoices");
    element("shiftFocus", SVGGElement).replaceChildren();
    element("shiftRoads", SVGGElement).replaceChildren(
      ...routeShapes(edges, current ? JSON.parse(current.roads) : null, vehicle),
    );
    el("checklist").hidden = !current;
    if (!current) {
      cars.replaceChildren(node("span", "园区道路　·　选择工单可查看对应车辆和设备"));
      element("shiftDots", SVGGElement).replaceChildren();
      el("mapTitle").textContent = "园区路网";
      el("mapCount").textContent = edges.length + " 条道路";
      return;
    }
    el("mapTitle").textContent = current.title;
    const items = stops.filter((stop) => !vehicle || stop.vehicle === vehicle);
    const count = (list) => list.filter((stop) => ["done", "resolved"].includes(stop.state)).length;
    el("mapCount").textContent = "完成 " + count(items) + " / " + items.length + " 台";
    cars.replaceChildren(
      ...["", ...new Set(stops.map((s) => s.vehicle))].map((id) => {
        const list = stops.filter((stop) => stop.vehicle === id);
        const label = id ? id + " 号车　" + count(list) + "/" + list.length : "全部车辆";
        const choice = button(
          label,
          () => {
            vehicle = id;
            page = 1;
            renderStops();
          },
          vehicle === id,
        );
        if (id) choice.className = "car" + id;
        return choice;
      }),
    );
    const keyword = search.value.trim().toUpperCase();
    const matches = items.filter((stop) => stop.device.includes(keyword));
    const groups = { "": "全部", pending: "待检查", issue: "待复核", complete: "已完成" };
    const inGroup = (s, key) =>
      !key || (key === "complete" ? ["resolved", "done"].includes(s.state) : key === s.state);
    el("stateChoices").replaceChildren(
      ...Object.entries(groups).map(([key, label]) =>
        button(
          label + " " + matches.filter((s) => inGroup(s, key)).length,
          () => {
            state = key;
            page = 1;
            renderStops();
          },
          key === state,
        ),
      ),
    );
    const rows = matches.filter((s) => inGroup(s, state));
    element("shiftDots", SVGGElement).replaceChildren(
      ...rows.map((stop) => {
        const dot = shape("circle", {
          cx: stop.x,
          cy: stop.y,
          r: rows.length > 100 ? 4 : 7,
          class: stop.state,
        });
        const title = shape("title", {});
        title.textContent = stop.device + " · " + states[stop.state];
        dot.append(title);
        return dot;
      }),
    );
    const pages = Math.max(1, Math.ceil(rows.length / pageSize));
    page = Math.min(pages, page);
    el("stopRows").replaceChildren(...rows.slice((page - 1) * pageSize, page * pageSize).map(row));
    el("stopCount").textContent = rows.length
      ? "共 " + rows.length + " 台　" + page + " / " + pages + " 页"
      : "没有符合条件的设备";
    prev.disabled = page === 1;
    next.disabled = page === pages;
  }
  function orderButton(order) {
    const active = order.id === current.id;
    const item = button(
      "",
      () => {
        selectedId = order.id;
        reset();
        refresh();
      },
      active,
    );
    const status = order.issues
      ? order.issues + " 待复核"
      : order.pending
        ? "待检查 " + order.pending
        : "已结单";
    const badge = node("span", status);
    badge.className = order.issues ? "issue" : order.pending ? "pending" : "done";
    const progress = document.createElement("progress");
    progress.max = order.total;
    progress.value = order.total - order.pending - order.issues;
    item.append(
      node("strong", order.title),
      badge,
      node("small", stamp(order.created) + " · " + order.creator),
      node("small", progress.value + " / " + order.total + " 台"),
      progress,
    );
    return item;
  }
  async function refresh() {
    const version = ++ticket;
    el("shiftDate").textContent = new Date().toLocaleDateString("zh-CN", { dateStyle: "full" });
    el("desk").setAttribute("aria-busy", "true");
    el("checklist").inert = el("orderPages").inert = true;
    if (!orders.length) el("orderList").textContent = "正在读取工单…";
    try {
      if (!edges.length) {
        const response = await fetch("./spatial/patrol.json", { signal: AbortSignal.timeout(8000) });
        if (!response.ok) throw new Error("园区路网加载失败");
        edges = (await response.json()).edges;
      }
      const result = await request(endpoint, "GET", undefined, {
        page: orderPage,
        filter: filter.value,
      });
      if (version !== ticket) return;
      if (!result.length && orderPage > 1) {
        orderPage--;
        return refresh();
      }
      const list = result.slice(0, 6);
      const order = list.find((o) => o.id === selectedId) ?? list[0];
      const entries = order
        ? await request("/api/inspections/stops", "GET", undefined, { id: order.id })
        : [];
      if (version !== ticket) return;
      if (order?.id !== selectedId) reset();
      selectedId = order?.id ?? "";
      orders = list;
      current = order;
      stops = entries;
      el("orderList").replaceChildren(...orders.map(orderButton));
      if (!orders.length) {
        const empty = document.createElement("div");
        empty.className = "emptyQueue";
        empty.append(
          node("h3", filter.value ? "没有匹配的工单" : "还没有巡检工单"),
          node(
            "p",
            filter.value
              ? "切换筛选条件查看其他工单。"
              : "新建巡检，框选园区设备并分车。生成工单后，可在这里接班和复核异常。",
          ),
          button(
            filter.value ? "查看全部" : "选择巡检区域",
            filter.value
              ? () => {
                  filter.value = "";
                  refresh();
                }
              : dispatch,
          ),
        );
        el("orderList").append(empty);
      }
      el("orderPages").hidden = orderPage === 1 && result.length <= 6;
      el("orderPage").textContent = "第 " + orderPage + " 页";
      back.disabled = orderPage === 1;
      more.disabled = result.length <= 6;
      renderStops();
    } catch (error) {
      if (version !== ticket) return;
      current = undefined;
      orders = stops = [];
      el("orderPages").hidden = true;
      el("orderList").replaceChildren(node("p", "读取失败，请刷新重试。"));
      renderStops();
      note(error.message, true);
    } finally {
      if (version === ticket) {
        el("desk").removeAttribute("aria-busy");
        el("checklist").inert = el("orderPages").inert = false;
      }
    }
  }
  el("newDispatch").onclick = dispatch;
  el("refreshOrders").onclick = () => {
    note("");
    refresh();
  };
  filter.onchange = () => {
    orderPage = 1;
    refresh();
  };
  search.oninput = () => {
    page = 1;
    renderStops();
  };
  back.onclick = () => {
    orderPage = Math.max(1, orderPage - 1);
    refresh();
  };
  more.onclick = () => {
    orderPage++;
    refresh();
  };
  prev.onclick = () => {
    page--;
    renderStops();
  };
  next.onclick = () => {
    page++;
    renderStops();
  };
  return { refresh, create };
}
