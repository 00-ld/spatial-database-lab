export function createSchedule({
  el,
  pause,
  nameOf,
  querySchedule,
  getRoute,
  seek,
  locateVisit,
}) {
  const panel = el("schedule"),
    start = el("depart"),
    wait = el("stay"),
    rows = el("itinerary");
  const feedback = el("scheduleStatus"),
    print = el("printPlan");
  let pending;
  function invalidate() {
    pending?.abort();
    print.disabled = true;
    rows.replaceChildren();
    el("visitPlan").hidden = true;
    el("visitTimes").replaceChildren();
    feedback.textContent = "出发时间或停留时长已变更，请重新计算。";
  }
  async function calculate() {
    invalidate();
    if (!start.reportValidity() || !wait.reportValidity()) return;
    const route = getRoute(),
      speed = el("speed").value;
    const request = new AbortController();
    pending = request;
    feedback.textContent = "正在计算到站时间…";
    try {
      const legs = route.legs.map((leg) =>
        leg.roads.map((id) => Number(id.slice(2))),
      );
      const times = await querySchedule(
        {
          departure: start.value,
          dwell: wait.value,
          speed,
          legs: JSON.stringify(legs),
        },
        request.signal,
      );
      if (request.signal.aborted) return;
      if (times.length !== route.legs.length) throw new Error("时刻表不完整");
      const station = (index, meters, arrival, departure) => {
        const row = rows.insertRow();
        for (const value of [
          nameOf(route.order[index]),
          meters,
          arrival,
          departure,
        ])
          row.insertCell().textContent = value;
        const labels = ["巡检站", "本段里程", "预计到达", "预计离开"];
        labels.forEach((label, i) => { row.cells[i].dataset.label = label; });
        const jump = document.createElement("button");
        jump.textContent = "在图上看";
        jump.onclick = () => {
          panel.close();
          seek(index ? route.legs[index - 1].arrival : 0);
        };
        row.insertCell().append(jump);
      };
      station(0, "—", "—", start.value.replace("T", " ") + ":00");
      for (const t of times)
        station(
          t.seq + 1,
          t.meters.toFixed(1) + " m",
          t.arrival,
          t.seq === times.length - 1 ? "—" : t.departure,
        );
      if (route.visits?.length) {
        el("visitBasis").textContent =
          "按首次符合 " + el("radius").value + " 米范围的路段估算，计入中间站停留，未计设备检查用时。";
        const depart = Date.parse(start.value + ":00Z");
        for (const visit of route.visits) {
          const prior = route.legs.filter((leg) => leg.arrival < visit.atMeters - 1e-7).length;
          const seconds = Math.round(visit.atMeters * 3.6 / Number(speed)) + prior * Number(wait.value) * 60;
          const eta = new Date(depart + seconds * 1000).toISOString().slice(0, 19).replace("T", " ");
          const row = el("visitTimes").insertRow();
          const values = [visit.id, "R" + String(visit.road).padStart(2, "0"),
            visit.meters.toFixed(1) + " 米", eta];
          values.forEach((value, index) => {
            const cell = row.insertCell();
            cell.textContent = value;
            cell.dataset.label = ["设备编号", "经过路段", "距设备", "预计经过"][index];
          });
          const jump = document.createElement("button");
          jump.textContent = "定位";
          jump.onclick = () => { panel.close(); locateVisit(visit); };
          row.insertCell().append(jump);
        }
        el("visitPlan").hidden = false;
      }
      feedback.textContent =
        "预计完成 " +
        times.at(-1).arrival +
        "　·　途中停留 " +
        (times.length - 1) * Number(wait.value) +
        " 分钟";
      print.disabled = false;
    } catch (error) {
      if (!request.signal.aborted)
        feedback.textContent =
          "暂时无法生成时刻表，请核对时间和路线后重试。";
    }
  }
  el("openSchedule").onclick = () => {
    pause();
    if (!start.value) {
      const now = new Date();
      start.value = new Date(now.getTime() - now.getTimezoneOffset() * 60000)
        .toISOString()
        .slice(0, 16);
    }
    el("taskInfo").textContent =
      el("car").value +
      "　·　" +
      el("speed").value +
      " km/h　·　" +
      Math.round(getRoute().meters).toLocaleString("zh-CN") +
      " 米";
    panel.showModal();
    void calculate();
  };
  start.oninput = wait.oninput = invalidate;
  panel.onclose = invalidate;
  el("closeSchedule").onclick = () => panel.close();
  el("calculate").onclick = calculate;
  print.onclick = () => window.print();
  el("printCoverage").onclick = () => window.print();
}
