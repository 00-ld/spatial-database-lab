// Build the manifest from the exact selection used to draw the map. Never
// export a partial response as a complete list or give one job to two drivers.
export function manifest({ ids, bounds, radius, vehicles, blocked, speed, targets, routes, unassigned, timing }) {
  const selected = new Set(ids ?? targets.map((device) => device.id));
  const remaining = new Set(selected);
  const devices = new Map(targets.map((device) => [device.id, device]));
  const closed = new Set(blocked);
  const location = (id) => {
    const device = devices.get(id);
    return device ? { x: device.x, y: device.y, kind: device.kind } : {};
  };
  const invalid = () => { throw new Error("设备清单和路线不一致，请重新规划"); };
  const sheets = routes.map((route) => {
    const roads = route.legs.flatMap((leg) => leg.roads);
    if (roads.some((road) => closed.has(road))) invalid();
    const used = new Set(roads.map((road) => Number(road.slice(2))));
    const field = timing?.walkSpeed > 0;
    const progress = timing?.progress?.find((p) => p.id === route.id);
    if (timing?.progress && (!progress || route.completed !== progress.completed ||
        route.delaySeconds !== progress.delaySeconds || route.completed > route.visits.length)) invalid();
    let work = 0, parking = 0, walking = 0, lastDelay = 0;
    const visits = route.visits.map((visit, i) => {
      const device = devices.get(visit.id);
      if (!remaining.delete(visit.id) || !used.has(visit.road) ||
          !device?.roads.some((r) => r.road === visit.road && r.meters <= radius)) invalid();
      if (timing) {
        const delay = visit.delaySeconds ?? 0;
        if (field) {
          const meters = device.roads.find((r) => r.road === visit.road).meters;
          if (Math.abs(visit.meters - meters) > 0.000001 ||
              visit.walkingSeconds !== Math.round(7.2 * visit.meters / timing.walkSpeed) ||
              visit.parkingSeconds !== timing.parkingSeconds ||
              Boolean(visit.completed) !== (i < (progress?.completed ?? 0)) ||
              !Number.isInteger(delay) || delay < lastDelay || delay > (progress?.delaySeconds ?? 0)) invalid();
          lastDelay = delay;
        }
        if (!Number.isInteger(visit.serviceSeconds) || visit.serviceSeconds <= 0 ||
            visit.serviceSeconds !== device.serviceSeconds ||
            visit.arrivalSeconds !== Math.round(visit.atMeters * 3.6 / speed) + work + parking + walking + delay ||
            visit.finishSeconds !== visit.arrivalSeconds + visit.serviceSeconds +
              (field ? visit.walkingSeconds + visit.parkingSeconds : 0)) invalid();
        work += visit.serviceSeconds;
        if (field) {
          parking += visit.parkingSeconds;
          walking += visit.walkingSeconds;
          return { ...visit, ...location(visit.id), serviceSource: device.serviceSource,
            historyCount: device.historyCount ?? 0, defaultSeconds: device.defaultSeconds };
        }
      }
      return { ...visit, ...location(visit.id) };
    });
    const drivingSeconds = Math.round(3.6 * route.meters / speed);
    if (timing && (route.serviceSeconds !== work || route.drivingSeconds !== drivingSeconds ||
        (field && (route.walkingSeconds !== walking || route.parkingSeconds !== parking)) ||
        route.finishSeconds !== drivingSeconds + work + walking + parking + (progress?.delaySeconds ?? 0))) invalid();
    return { ...route, visits, drivingSeconds };
  });
  const pending = unassigned.map((item) => {
    if (!remaining.delete(item.id)) invalid();
    return { ...item, ...location(item.id) };
  });
  if (remaining.size) invalid();
  if (timing) {
    const times = sheets.map((r) => r.finishSeconds);
    const last = Math.max(0, ...times);
    const budget = (Date.parse(timing.deadline + "Z") - Date.parse(timing.departure + "Z")) / 1000;
    if (!(budget > 0) || budget !== timing.budgetSeconds ||
        last !== timing.finishSeconds || last - Math.min(last, ...times) !== timing.spreadSeconds ||
        timing.onTime !== (sheets.length > 0 && pending.length === 0 && last <= budget)) invalid();
  }
  return {
    coordinateFrame: "MODEL_ALGORITHM_METERS", selection: ids ? "ids" : "rectangle",
    bounds: ids ? null : bounds, radiusMeters: radius, speedKmh: speed,
    vehicles, blocked: [...closed], complete: !pending.length,
    total: selected.size, assigned: selected.size - pending.length,
    totalMeters: sheets.reduce((sum, r) => sum + r.meters, 0),
    routes: sheets, unassigned: pending,
    ...(timing ? { timing } : {}),
  };
}

export function exportPlan(plan) {
  const data = manifest(plan);
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
  const warning = !data.complete ? "-含待安排设备" : data.timing && !data.timing.onTime ? "-预计超时" : "";
  link.download = "区域巡检调度单" + warning + ".json";
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 30000);
}

const roadNo = (road) => "R" + String(road).padStart(2, "0");
const fmt = (value) => Math.round(value).toLocaleString("zh-CN");


const printCSS = `
@page { size: A4; margin: 14mm; }
body { font: 14px/1.55 "Microsoft YaHei",sans-serif; color:#173731; margin:0 auto; max-width:185mm; }
button { background:#056859; color:white; border:none; font:inherit; padding:8px 24px; border-radius:5px; cursor:pointer; }
nav { padding:10px 0; position:sticky; top:0; background:white; border-bottom:1px solid #a5bcba; }
h1 { font-size:21px; margin:16px 0 8px; }
p { margin:7px 0; }
.alert { color:#993500; font-weight:600; }
section { margin-bottom:40px; }
table { width:100%; border-collapse:collapse; font-size:13px; }
th,td { padding:5px 6px; border-bottom:1px solid #abbfbb; text-align:left; overflow-wrap:anywhere; }
th { border-top:2px solid #175d51; }
tr { break-inside:avoid; }
@media print { nav { display:none; } section { margin:0; } section+section { break-before:page; } }
`;

// Render user-supplied IDs as text. The preview is printable even after
// the dispatch dialog has been closed or a different area has been selected.
export function printPlan(plan, nameOf) {
  const data = manifest(plan);
  const preview = window.open("", "_blank");
  if (!preview) return window.alert("请允许打开打印预览窗口后重试。");
  preview.opener = null;
  const doc = preview.document;
  doc.title = "区域巡检调度单";
  doc.documentElement.lang = "zh-CN";
  function add(parent, tag, text) {
    const element = doc.createElement(tag);
    if (text != null) element.textContent = text;
    parent.append(element);
    return element;
  }
  // Construct the print sheet in the preview's own document to ensure
  // pagination is available synchronously, before the print button appears.
  const sheetStyle = new doc.defaultView.CSSStyleSheet();
  sheetStyle.replaceSync(printCSS);
  doc.adoptedStyleSheets = [sheetStyle];
  const nav = add(doc.body, "nav");
  add(nav, "button", "打印调度单").onclick = () => preview.print();
  nav.append("　各车分开打印，可在打印窗口选择页码。");
  const note = "选中 " + data.total + " 台，已分配 " + data.assigned + " 台，待安排 " + data.unassigned.length + " 台";
  const t = data.timing;
  const stamp = (seconds) => {
    const start = Date.parse(t.departure + "Z");
    return new Date(start + seconds * 1000).toISOString().slice(0, 19).replace("T", " ");
  };
  const clock = (seconds) => {
    const value = stamp(seconds);
    return value.slice(0, 10) === t.departure.slice(0, 10) ? value.slice(11) : value;
  };
  const sheet = (title) => {
    const section = add(doc.body, "section");
    add(section, "h1", title);
    const summary = add(section, "p", note + "　｜　覆盖半径 " + data.radiusMeters + " 米");
    if (!data.complete) summary.className = "alert";
    if (t) {
      const state = !data.complete ? "未全部分配" : t.onTime ? "预计按时" : "预计超时";
      const info = add(section, "p", "出发 " + stamp(0) + "　截止 " + stamp(t.budgetSeconds) + "　" + state);
      if (!t.onTime) info.className = "alert";
    }
    return section;
  };
  function table(parent, titles, rows) {
    const grid = add(parent, "table");
    const head = grid.createTHead().insertRow();
    for (const title of titles) add(head, "th", title);
    const body = grid.createTBody();
    for (const values of rows) {
      const row = body.insertRow();
      for (const value of values) row.insertCell().textContent = value;
    }
  }
  for (const route of data.routes) {
    const page = sheet(route.id + " 号车　｜　巡检任务单");
    add(page, "p", nameOf(route.start) + " → " + nameOf(route.end) + "　｜　" + route.visits.length + " 台　｜　" +
      fmt(route.meters) + " 米　｜　行车约 " + (route.drivingSeconds / 60).toFixed(1) + " 分钟");
    const roads = route.legs.flatMap((leg) => leg.roads.map((road) => roadNo(Number(road.slice(2)))));
    add(page, "p", roads.join(" → "));
    if (t) {
      add(page, "p", "预计完工 " + stamp(route.finishSeconds) + "　检查合计 " +
        (route.serviceSeconds / 60).toFixed(1) + " 分钟　含末台至终点行驶");
      if (t.walkSpeed) {
        const mins = (s) => Number((s / 60).toFixed(2));
        add(page, "p", "停车 " + mins(route.parkingSeconds) + " 分　步行往返 " +
          mins(route.walkingSeconds) + " 分（" + t.walkSpeed + " km/h）　已完成 " +
          route.completed + " 台　累计延误 " + mins(route.delaySeconds) + " 分");
        const transfers = new Map(t.transfers?.map((x) => [x.id, x.from]));
        const sent = t.transfers?.filter((x) => x.from === route.id);
        if (sent?.length) add(page, "p", "已转交　" + sent.map((x) => x.id + " → " + x.to + " 号车").join("、"));
        table(page, ["序号", "设备编号", "路段", "到路边", "停/走(秒)", "检查(分)", "回车", "状态/结果"],
          route.visits.map((v, i) => [i + 1, v.id, roadNo(v.road), clock(v.arrivalSeconds),
            v.parkingSeconds + "/" + v.walkingSeconds, mins(v.serviceSeconds), clock(v.finishSeconds),
            v.completed ? "已完成" : transfers.has(v.id) ? transfers.get(v.id) + " 转入" : ""]));
      } else table(page, [route.id + " 号车", "设备编号", "路段", "预计到达", "作业时长", "预计查完", "结果"],
        route.visits.map((v, i) => [i + 1, v.id, roadNo(v.road), clock(v.arrivalSeconds),
          v.serviceSeconds / 60 + " 分钟", clock(v.finishSeconds), ""]));
    } else {
      add(page, "p", "按 " + data.speedKmh + " 千米/小时估算，未计作业时间。经过设备附近后，请核实并记录检查结果。");
      table(page, [route.id + " 号车", "设备编号", "路段", "距道路", "累计里程", "检查结果"],
      route.visits.map((v, i) => [i + 1, v.id, roadNo(v.road), v.meters.toFixed(1) + " 米", fmt(v.atMeters) + " 米", ""]));
    }
    add(page, "p", "巡检人 __________________　　　　日期 ______________");
  }
  if (data.unassigned.length) {
    const page = sheet("待安排设备　｜　需另行处理");
    table(page, ["序号", "设备编号", "原因", "处理记录"],
      data.unassigned.map((v, i) => [i + 1, v.id, v.reason, ""]));
  }
}
