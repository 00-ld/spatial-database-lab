import { mountFleet } from "./fleet.js";
import { exportPlan, printPlan, manifest } from "./fleet-output.js";
import { mountRequired } from "./required.js";
import { planRequired } from "./required-route.js";
import { createSchedule } from "./schedule.js";
import { planTask } from "./coverage-plans.js";
import { buildNetwork, planRoute } from "./routing.js";
import { createCoverage } from "./coverage.js";
import { createPatrolMap } from "./patrol-map.js";

const circuits = [
  [15, 3, 24, 23, 17],
  [1, 9, 19, 16, 8],
  [24, 23, 29, 33, 24],
  [8, 27, 24, 11, 13],
];
const names = [
  "西北角",
  "北路西口",
  "北路中口",
  "北路东口",
  "北路东二口",
  "东北路口",
  "北路东端",
  "西南角",
  "南路西口",
  "南路中口",
  "南路东口",
  "南路东二口",
  "东南路口",
  "南路东端",
  "西侧中路口",
  "西侧南路口",
  "东侧中路口",
  "西支路西端",
  "西支路东端",
  "中路西口",
  "中路中央口",
  "中路东口",
  "中路东二口",
  "南区西口",
  "南区中央口",
  "南区东口",
  "南区东二口",
  "东南支路口",
  "中心西路口",
  "中心路口",
  "南支路西口",
  "中心东路口",
  "南支路东口",
  "中心东端",
];
const nameOf = (id) => id.slice(-2) + " · " + names[Number(id.slice(2)) - 1];
const preset = (i) => circuits[i].map((n) => "n-" + String(n).padStart(3, "0"));
const lengthLabel = (m) => Math.round(m).toLocaleString("zh-CN") + " 米";
const legName = (road) =>
  road.id.slice(-2) + " · " + road.from.slice(-2) + " ↔ " + road.to.slice(-2);
const option = (text, value) => new Option(text, value);

export async function mountPatrol(
  root,
  requestRoads,
  queryCoverage,
  querySchedule,
  loadDevices,
  saveRecord,
  createOrder,
) {
  const el = (id) => root.getElementById(id);
  const network = buildNetwork(await requestRoads());
  const car = el("car"),
    barrier = el("barrier"),
    scrub = el("scrub"),
    play = el("play");
  let stops = preset(0),
    mode = "visit",
    isOptimal = true,
    targets = [],
    keepStops = true,
    route,
    alternate,
    plans,
    distance = 0,
    animation = 0,
    lastTick = 0;
  const blocked = new Set();
  const map = createPatrolMap(el, network, nameOf, pick);
  el("summary").textContent =
    network.places.size + " 个路口　/　" + network.roads.size + " 条路段";
  const speed = () => Number(el("speed").value) / 3.6;
  const status = (text) => {
    el("hint").textContent = text;
  };
  const activeStops = () => keepStops ? stops : [stops[0], stops.at(-1)];
  function locateVisit(visit) {
    const device = targets.find((t) => t.id === visit.id);
    if (!device || !route) return;
    pause();
    distance = visit.atMeters;
    refreshVehicle();
    map.locate(device);
    status(visit.id + " · 距路段 " + visit.meters.toFixed(1) + " 米");
  }
  if (loadDevices) mountFleet(root, {
    network, load: loadDevices, saveRecord, exportPlan,
    createOrder: createOrder && ((plan, id, title) => createOrder(manifest(plan), id, title)),
    printPlan: (plan) => printPlan(plan, nameOf),
    snapshot() {
      pause();
      const vehicles = circuits.map((_, i) => {
        const task = preset(i);
        return { id: String(i + 1).padStart(2, "0"), start: task[0], end: task.at(-1) };
      });
      return { vehicles, blocked: new Set(blocked), speed: Number(el("speed").value) };
    },
  });
  if (loadDevices) mountRequired(root, {
    load: loadDevices,
    snapshot() {
      pause();
      return {
        network, stops: [...stops], blocked: new Set(blocked), keepStops,
        ids: targets.map((t) => t.id), radius: Number(el("radius").value), route,
      };
    },
    apply(next, proposal, radius, keep) {
      const before = { targets, keepStops, radius: el("radius").value };
      function select(items, retain, limit, ready) {
        targets = items;
        keepStops = !items.length || retain;
        const field = el("radius");
        if (field.value !== String(limit)) {
          field.value = String(limit);
          field.dispatchEvent(new Event("change"));
        }
        replan(ready);
        el("fit").click();
      }
      select(next, keep, radius ?? before.radius, proposal);
      el("undoGap").hidden = false;
      el("undoGap").textContent = "撤销调整";
      el("undoGap").onclick = () => {
        select(before.targets, before.keepStops, before.radius);
        if (route) status("已恢复调整前的巡检任务。");
      };
    },
  });
  el("editRequired").onclick = () => el("chooseRequired").click();
  createSchedule({
    locateVisit,
    el,
    pause,
    nameOf,
    querySchedule,
    getRoute: () => route,
    seek: (meters) => {
      distance = meters;
      pause();
      refreshVehicle();
      el("fit").click();
    },
  });
  const refreshCoverage = createCoverage({
    root,
    query: queryCoverage,
    addStop: applyDetour,
    switchOrder() {
      isOptimal = !isOptimal;
      replan();
    },
    nameOf,
    pause,
    locate(device) {
      map.locate(device);
      status(
        device.id +
          " · 距当前路线 " +
          device.meters.toFixed(2) +
          " 米，红点为设备位置。",
      );
    },
  });
  function setMode(value) {
    mode = value;
    for (const b of root.querySelectorAll("[data-mode]"))
      b.setAttribute("aria-pressed", String(b.dataset.mode === mode));
    status(
      {
        visit: "选择白色路口添加巡检点",
        start: "选择出发路口",
        end: "选择终点，选中起点可规划环线",
        block: "选择路段封闭或恢复通行",
      }[mode],
    );
  }
  function addStop(id) {
    if (!keepStops) {
      if (activeStops().includes(id)) return status("此路口已在任务中。");
      stops = activeStops();
      keepStops = true;
    }
    if (stops.length >= 8) return status("最多可设置 6 个巡检点。");
    if (stops.includes(id)) return status("该路口已在任务中，请选择其他路口。");
    stops.splice(stops.length - 1, 0, id);
    replan();
  }
  function applyDetour(id) {
    if (!plans?.[Number(id.slice(2))] || stops.includes(id)) return false;
    const before = [...stops];
    addStop(id);
    el("undoGap").hidden = false;
    el("undoGap").onclick = () => {
      stops = before;
      replan();
      el("fit").click();
      status("已撤销补巡，恢复原路线。");
    };
    return true;
  }
  function pick(id, road) {
    if (mode === "block") {
      if (!road) return status("请点选路段中部，也可在任务面板选择路段。");
      toggleBlock(road);
      return;
    }
    if (!id) return status("请点选白色路口，或在任务面板选择位置。");
    if (mode === "visit") return addStop(id);
    if (stops.slice(1, -1).includes(id))
      return status("该位置已设为巡检点，请先移除。");
    stops[mode === "start" ? 0 : stops.length - 1] = id;
    setMode("visit");
    replan();
  }
  function toggleBlock(id) {
    const isClosed = blocked.has(id);
    if (isClosed) blocked.delete(id);
    else blocked.add(id);
    replan();
    if (route)
      status(
        (isClosed ? "已恢复 " : "已封闭 ") +
          legName(network.roads.get(id)) +
          "，已重新规划。",
      );
  }
  function drawStops(order) {
    const list = el("stops");
    list.replaceChildren();
    order.forEach((id, i) => {
      const last = i === order.length - 1,
        mid = i > 0 && !last;
      const index = last ? stops.length - 1 : stops.indexOf(id);
      const row = document.createElement("div"),
        badge = document.createElement("span"),
        select = document.createElement("select");
      row.className = "stop";
      badge.textContent = i === 0 ? "起" : last ? "终" : String(i);
      select.setAttribute(
        "aria-label",
        mid ? "巡检点 " + i : last ? "终点" : "起点",
      );
      for (const key of network.places.keys()) {
        const o = option(nameOf(key), key);
        o.disabled =
          key !== id &&
          (mid ? stops.includes(key) : stops.slice(1, -1).includes(key));
        select.add(o);
      }
      select.value = id;
      select.onchange = () => {
        stops[index] = select.value;
        replan();
      };
      row.append(badge, select);
      if (mid) {
        const remove = document.createElement("button");
        remove.textContent = "×";
        remove.setAttribute("aria-label", "移除巡检点 " + i);
        remove.onclick = () => {
          stops.splice(index, 1);
          replan();
        };
        row.append(remove);
      }
      list.append(row);
    });
    el("addStop").disabled = activeStops().length >= 8;
    el("addStop").onclick = () => {
      setMode("visit");
      status("请在地图上点选新的白色路口，或从列表选择。");
      el("newStop").hidden = false;
      el("newStop").focus();
    };
    const select = el("newStop");
    select.hidden = true;
    select.replaceChildren(option("请选择新增路口", ""));
    for (const key of network.places.keys())
      if (!activeStops().includes(key)) select.add(option(nameOf(key), key));
    select.onchange = () => {
      if (select.value) addStop(select.value);
    };
  }
  function describe() {
    el("routeConfig").textContent =
      el("speed").value + " km/h · " +
      (blocked.size ? "已封闭 " + blocked.size + " 段" : "全部通行");
    el("length").textContent = route ? lengthLabel(route.meters) : "不可达";
    const minutes = route ? route.meters / speed() / 60 : 0;
    el("duration").textContent = route ? minutes.toFixed(1) + " 分钟" : "—";
    if (targets.length) {
      const delta = route && alternate ? Math.round(route.meters - alternate.meters) : 0;
      el("comparison").textContent = !route
        ? "无法经过全部必查设备，请调整封路、半径或设备。"
        : "已覆盖全部必查设备" + (delta ? " · 比仅巡路口多走 " + lengthLabel(delta) : " · 无需绕行");
      return;
    }
    let text = "当前路线不可达，请解除封路或调整任务。";
    if (route) {
      const best = isOptimal ? route : alternate;
      const saved = route.originalMeters - best.meters;
      text =
        saved > 0.5
          ? (isOptimal ? "比添加顺序少走 " : "调整顺序可少走 ") +
            lengthLabel(saved) +
            "（" +
            ((100 * saved) / route.originalMeters).toFixed(1) +
            "%）"
          : "当前顺序已是最短路线";
      if (!route.meters) text = "起终点重合，请添加巡检点或更改终点。";
      if (blocked.size && route.meters) {
        const base = planRoute(network, stops, new Set(), isOptimal);
        const extra = route.meters - base.meters;
        text +=
          extra > 0.5
            ? "。封路绕行增加 " + lengthLabel(extra)
            : "。封路未增加里程";
      }
    }
    el("comparison").textContent = text;
  }
  const quick = el("quickDevice");
  function updateSearch() {
    el("quickSearch").textContent = quick.value.trim()
      ? route?.meters ? "查询补巡" : "查设备"
      : "查看可补巡";
  }
  quick.oninput = updateSearch;
  function replan(proposal) {
    el("undoGap").textContent = "撤销补巡";
    el("undoGap").hidden = true;
    el("undoGap").onclick = null;
    distance = 0;
    pause();
    const required = targets.length > 0;
    const effective = activeStops();
    if (required) {
      // No single-stop suggestion or order change may silently drop a required site.
      route = proposal ?? planRequired(network, effective, blocked, targets);
      alternate = planRoute(network, effective, blocked, true);
      const edges = (r) => r.legs.flatMap((leg) => leg.roads.map((id) => Number(id.slice(2))));
      plans = route?.meters
        ? { 0: edges(route), "-1": edges(alternate?.meters ? alternate : route) }
        : null;
    } else {
      ({ route, alternate, plans } = planTask(network, stops, blocked, isOptimal));
    }
    const order = route?.order ?? effective;
    drawStops(order);
    map.render(order, route, blocked, targets);
    el("requiredTask").hidden = !required;
    el("requiredLabel").textContent = required ? "必查设备 · " + targets.length : "必查设备";
    el("orderChoice").hidden = required;
    el("quickForm").hidden = required;
    el("editRequired").hidden = !required;
    el("radius").disabled = required;
    el("requiredSummary").textContent = route
      ? "必查顺序 · " + targets.length + " 台 · " + el("radius").value + " 米内"
      : "必查设备 · 暂无可行路线";
    const list = el("visitOrder");
    list.replaceChildren();
    for (const [i, visit] of (route?.visits ?? targets).entries()) {
      const entry = document.createElement("button");
      entry.textContent = (i + 1) + "　" + visit.id;
      const info = document.createElement("span");
      info.textContent = route
        ? "R" + String(visit.road).padStart(2, "0") + " · " + visit.meters.toFixed(1) + " 米"
        : "待重排";
      entry.append(info);
      entry.disabled = !route;
      entry.onclick = () => locateVisit(visit);
      list.append(entry);
    }
    refreshCoverage(plans, isOptimal, route?.meters, alternate?.meters, required);
    el("manual").setAttribute("aria-pressed", String(!isOptimal));
    el("optimal").setAttribute("aria-pressed", String(isOptimal));
    barrier.replaceChildren(
      option(blocked.size ? "已封闭 " + blocked.size + " 段" : "全部通行", ""),
    );
    for (const road of network.roads.values())
      barrier.add(
        option(
          (blocked.has(road.id) ? "恢复 " : "封闭 ") + legName(road),
          road.id,
        ),
      );
    el("clearBlocked").hidden = !blocked.size;
    el("closedKey").hidden = !blocked.size;
    const legs = el("legs");
    legs.replaceChildren();
    for (const leg of route?.legs ?? []) {
      const item = document.createElement("li");
      item.textContent =
        leg.from.slice(-2) +
        " → " +
        leg.to.slice(-2) +
        "　" +
        lengthLabel(leg.meters) +
        " · " +
        leg.roads.map((id) => "R" + id.slice(-2)).join(" / ");
      legs.append(item);
    }
    el("findGaps").disabled =
      el("openSchedule").disabled =
      el("download").disabled =
      play.disabled =
      scrub.disabled =
        !route?.meters;
    describe();
    updateSearch();
    refreshVehicle();
    setMode(mode);
    if (required) status(route
      ? "点击设备编号查看沿途位置"
      : "无法覆盖全部必查设备，请调整封路或修改必查清单。");
    else if (!route) status("路网已断开，请调整站点或解除封路。");
  }
  function refreshVehicle() {
    if (!route?.meters) {
      el("progress").textContent = "暂无可行路线";
      el("odo").textContent = "";
      scrub.value = "0";
      return;
    }
    map.move(route, distance);
    const next = route.legs.find((leg) => leg.arrival > distance);
    const message = next ? "下一站　" + nameOf(next.to) : "已到达终点";
    if (el("progress").textContent !== message)
      el("progress").textContent = message;
    el("odo").textContent =
      Math.round(distance) + " / " + lengthLabel(route.meters);
    scrub.value = String(Math.round((distance / route.meters) * 1000));
  }
  function updatePlay() {
    play.querySelector("span").textContent = animation
      ? "暂停模拟"
      : !distance
        ? "开始模拟"
        : distance >= route?.meters
          ? "重新模拟"
          : "继续模拟";
    play
      .querySelector("path")
      .setAttribute(
        "d",
        animation ? "M6 5h4v14H6zM15 5h4v14h-4z" : "M6 4v16l14-8Z",
      );
  }
  function pause() {
    cancelAnimationFrame(animation);
    animation = 0;
    updatePlay();
  }
  function tick(now) {
    if (document.hidden || !el("patrol").getClientRects().length) {
      pause();
      return;
    }
    distance = Math.min(
      route.meters,
      distance + ((now - lastTick) / 1000) * speed() * Number(el("rate").value),
    );
    lastTick = now;
    refreshVehicle();
    if (distance >= route.meters) pause();
    else animation = requestAnimationFrame(tick);
  }
  play.onclick = () => {
    if (animation) {
      pause();
      return;
    }
    if (distance >= route.meters) distance = 0;
    lastTick = performance.now();
    animation = requestAnimationFrame(tick);
    updatePlay();
  };
  scrub.oninput = () => {
    distance = (route.meters * Number(scrub.value)) / 1000;
    pause();
    refreshVehicle();
  };
  for (const b of root.querySelectorAll("[data-mode]"))
    b.onclick = () => setMode(b.dataset.mode);
  el("manual").onclick = () => {
    isOptimal = false;
    replan();
  };
  el("optimal").onclick = () => {
    isOptimal = true;
    replan();
  };
  el("swap").onclick = () => {
    stops.reverse();
    replan();
  };
  barrier.onchange = () => {
    if (barrier.value) toggleBlock(barrier.value);
  };
  el("clearBlocked").onclick = () => {
    blocked.clear();
    replan();
  };
  el("speed").onchange = describe;
  function reset() {
    targets = [];
    keepStops = true;
    stops = preset(car.selectedIndex);
    isOptimal = true;
    mode = "visit";
    el("speed").value = "10";
    el("rate").value = "20";
    el("fit").click();
    replan();
  }
  car.onchange = reset;
  el("restore").onclick = () => {
    blocked.clear();
    quick.value = "";
    reset();
  };
  el("download").onclick = () => {
    const task = {
      car: car.selectedIndex + 1,
      coordinateFrame: "MODEL_ALGORITHM_METERS",
      speedKmh: Number(el("speed").value),
      seconds: route.meters / speed(),
      blocked: [...blocked],
      ...(targets.length ? { requiredIds: targets.map((t) => t.id),
        radiusMeters: Number(el("radius").value) } : {}),
      ...route,
    };
    const link = document.createElement("a");
    link.href = URL.createObjectURL(
      new Blob([JSON.stringify(task, null, 2)], { type: "application/json" }),
    );
    link.download = "巡检路线.json";
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  };
  document.addEventListener("visibilitychange", () => {
    if (document.hidden && animation) pause();
  });
  replan();
  return function inspectTask() {
    pause();
    const original = route,
      limit = el("radius").value,
      snapshot = plans ?? {};
    const nodeId = (n) => "n-" + String(n).padStart(3, "0");
    const path = (n) =>
      (snapshot[n] ?? [])
        .map((road) => {
          const edge = network.roads.get("e-" + String(road).padStart(3, "0"));
          return "M" + edge.points.map((p) => p.x + "," + p.y).join("L");
        })
        .join(" ");
    return {
      limit,
      required: targets.length > 0,
      plans: JSON.stringify(snapshot),
      path,
      name: (n) => nameOf(nodeId(n)),
      vehicle: car.selectedOptions[0].textContent,
      meters: route?.meters ?? 0,
      isFull: stops.length >= 8,
      apply(item) {
        if (
          original !== route ||
          limit !== el("radius").value ||
          !Number.isInteger(item.stopId) ||
          item.stopId < 1 ||
          !snapshot[item.stopId]
        )
          return false;
        if (!applyDetour(nodeId(item.stopId))) return false;
        map.locate(item);
        status(
          item.id +
            " · 已加入补巡，距新路线 " +
            item.afterMeters.toFixed(1) +
            " 米",
        );
        return true;
      },
    };
  };
}

if (document.getElementById("patrol")) {
  const target = new URL("/staff/index.html", location.origin);
  if (location.port === "5173") target.searchParams.set("park", "1");
  target.hash = "flow";
  location.replace(target.href);
}
