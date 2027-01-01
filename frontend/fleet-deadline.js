// Times on the dispatch board are local wall-clock readings. Use the UTC
// calendar for arithmetic only, so the operator's browser zone cannot shift them.
function instant(value) {
  return Date.parse(value + "Z");
}

export function finishAt(departure, seconds) {
  const start = instant(departure);
  const end = start + seconds * 1000;
  const days = Math.floor(end / 86400000) - Math.floor(start / 86400000);
  return (days ? "+" + days + "天 " : "") + new Date(end).toISOString().slice(11, 19);
}

function duration(seconds) {
  const hours = Math.floor(seconds / 3600), min = Math.floor(seconds / 60) % 60;
  return (hours ? hours + "时" : "") + (min ? min + "分" : "") +
    (seconds % 60 || !seconds ? seconds % 60 + "秒" : "");
}

export function scheduleInBackground(payload, signal) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL("./fleet-worker.js", import.meta.url), { type: "module" });
    const abort = () => stop(reject, signal.reason);
    function stop(done, value) {
      signal.removeEventListener("abort", abort);
      worker.terminate();
      done(value);
    }
    signal.addEventListener("abort", abort, { once: true });
    worker.onmessage = ({ data }) => stop(resolve, data);
    worker.onerror = worker.onmessageerror = () => stop(reject, new Error("排程失败"));
    try {
      worker.postMessage(payload);
    } catch (error) {
      stop(reject, error);
    }
  });
}

export function mountDeadline(el, compute, getPlan) {
  const dialog = el("fleetDialog"), departure = el("fleetDeparture"),
    deadline = el("fleetDeadline"), service = el("fleetService"),
    editor = el("fleetEditor"), search = el("fleetSearch"),
    durations = el("fleetDurations"), edit = el("fleetEdit");
  const now = new Date();
  const today = new Date(now.valueOf() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  departure.value = today + "T08:00";
  deadline.value = today + "T09:00";
  let timed = false, overrides = new Map(), draft;
  const uniform = () => service.value ? Math.round(service.valueAsNumber * 60) : null;
  const minutes = (seconds) => Number((seconds / 60).toFixed(2));

  function mode(enabled) {
    if (timed === enabled) return;
    timed = enabled;
    el("fleetTimed").setAttribute("aria-pressed", String(timed));
    el("fleetRegular").setAttribute("aria-pressed", String(!timed));
    el("fleetConfig").hidden = !timed;
    dialog.classList.toggle("timed", timed);
    el("fleetCars").firstChild.textContent = timed ? "可用车辆" : "参与车辆";
    compute();
  }
  el("fleetTimed").onclick = () => mode(true);
  el("fleetRegular").onclick = () => mode(false);
  for (const input of [departure, deadline, service]) input.oninput = () => compute();

  // Changes in the editor take effect together. A per-device value takes
  // precedence over the uniform duration, then the database estimate.
  function filterRows() {
    const query = search.value.trim().toUpperCase();
    let matches = 0;
    for (const row of durations.children) {
      row.hidden = !row.dataset.id.includes(query);
      if (!row.hidden) matches++;
    }
    durations.scrollTop = 0;
    el("fleetMatch").textContent = matches + " 台";
  }
  search.oninput = filterRows;
  edit.onclick = () => {
    const plan = getPlan();
    if (!plan) return;
    draft = new Map(overrides);
    const rows = document.createDocumentFragment();
    const baseline = uniform();
    for (const target of plan.targets) {
      const row = document.createElement("label");
      const label = document.createElement("b"), hint = document.createElement("span");
      const input = document.createElement("input");
      row.dataset.id = input.dataset.id = label.textContent = target.id;
      const baseMinutes = minutes(baseline ?? target.defaultSeconds);
      hint.textContent = (baseline ? "统一 " : target.historyCount ? "历史 " + target.historyCount + " 次 · " : "类型 ") + baseMinutes + " 分";
      input.type = "number";
      input.min = "0.1";
      input.max = "1440";
      input.step = "0.1";
      input.placeholder = String(baseMinutes);
      input.setAttribute("aria-label", target.id + " 检查分钟数");
      if (draft.has(target.id)) input.value = String(minutes(draft.get(target.id)));
      input.oninput = () => {
        if (input.value) draft.set(target.id, Math.round(input.valueAsNumber * 60));
        else draft.delete(target.id);
      };
      row.append(label, hint, input);
      rows.append(row);
    }
    durations.replaceChildren(rows);
    search.value = "";
    filterRows();
    editor.showModal();
    search.focus();
  };
  el("fleetDefaults").onclick = () => {
    for (const row of durations.children) {
      draft.delete(row.dataset.id);
      row.querySelector("input").value = "";
    }
    search.value = "";
    filterRows();
  };
  el("fleetCancel").onclick = () => editor.close();
  el("fleetSave").onclick = () => {
    const invalid = durations.querySelector("input:invalid");
    if (invalid) {
      search.value = "";
      filterRows();
      invalid.reportValidity();
      return;
    }
    overrides = draft;
    editor.close();
    compute();
  };

  function config() {
    if (!timed) return null;
    const start = departure.value, end = deadline.value;
    if (![start, end].every((v) => /^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(v)))
      return { error: "请填写完整的出发与截止日期和时间。" };
    const budgetSeconds = (instant(end) - instant(start)) / 1000;
    if (!Number.isFinite(budgetSeconds) || budgetSeconds <= 0)
      return { error: "截止时间须晚于出发时间，跨日请调整日期。" };
    if (!service.validity.valid) return { error: "每台检查时间需在 0.1 至 1440 分钟之间，最多一位小数。" };
    return { departure: start, deadline: end, budgetSeconds };
  }

  function withDurations(targets) {
    const baseline = uniform();
    let count = 0;
    const adjusted = targets.map((t) => {
      if (overrides.has(t.id)) count++;
      return { ...t, defaultSeconds: t.serviceSeconds,
        serviceSource: overrides.has(t.id) ? "device" : baseline ? "uniform" : t.historyCount ? "history" : "type",
        serviceSeconds: overrides.get(t.id) ?? baseline ?? t.serviceSeconds };
    });
    edit.textContent = count ? "单台设置 · " + count : "单台设置";
    return adjusted;
  }

  function render({ timing, routes, unassigned, targets }) {
    const advice = el("fleetAdvice"), table = el("fleetOptions"), body = table.tBodies[0];
    body.replaceChildren();
    advice.hidden = !timing;
    table.hidden = !timing?.options.length;
    if (!timing) return;
    edit.disabled = !targets.length;
    const { finishSeconds, spreadSeconds, budgetSeconds, onTime } = timing;
    const clock = (seconds) => finishAt(timing.departure, seconds);
    const n = routes.length;
    const partial = unassigned.length > 0;
    const status = el("fleetStatus");
    const title = !targets.length && !partial ? "请重新框选设备"
      : !n ? "没有可执行的任务"
      : partial ? "仅安排可达设备 · " + n + " 辆"
      : onTime ? "建议出动 " + n + " 辆车" : "预计超时 · 最快方案 " + n + " 辆";
    el("fleetRecommendation").textContent = title;
    el("fleetFinish").textContent = n ? clock(finishSeconds) + " 完工" : "";
    el("fleetSpread").textContent = n ? "完工差 " + duration(spreadSeconds) + "　·　" +
      (finishSeconds > budgetSeconds ? "超时 " : "余量 ") + duration(Math.abs(budgetSeconds - finishSeconds)) : "";
    advice.classList.toggle("late", !onTime && (n > 0 || partial));
    status.classList.toggle("late", !onTime && (n > 0 || partial));
    if (partial) status.textContent = unassigned.length + " 台未分配，无法按时完成全部任务。";
    else if (n) status.textContent = onTime
      ? "按期方案中优先少用车，再平衡各车完工时间。"
      : "现有车辆预计无法按时完成，请增加可用车辆或延后截止时间。";
    for (const option of timing.options) {
      const row = body.insertRow();
      const picked = option.count === n;
      row.classList.toggle("picked", picked);
      const eligible = option.assigned === undefined || option.assigned === targets.length;
      const outcome = partial || !eligible ? "未全覆盖" : option.onTime ? "按时" : "超时";
      const values = [option.count + " 辆", option.ids.join("、"), clock(option.finishSeconds), outcome];
      for (const value of values) row.insertCell().textContent = value;
      if (!option.onTime || partial) row.lastChild.className = "late";
    }
    el("fleetNote").textContent = "检查时间按设备预估，可单独调整。已计入车辆驶至终点的时间。";
  }
  function clear() {
    edit.disabled = el("fleetAdvice").hidden = el("fleetOptions").hidden = true;
    el("fleetStatus").classList.remove("late");
  }
  return { config, withDurations, render, clear };
}
