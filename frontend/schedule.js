export function createSchedule({
  el,
  pause,
  nameOf,
  querySchedule,
  getRoute,
  seek,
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
