import { finishAt } from "./fleet-deadline.js";

export const fieldBar = `
  <div id="fleetFieldBar" hidden>
    <label>每台停车<input id="fleetParking" type="number" min="0" max="3600" step="1" value="30" required>秒</label>
    <label>步速<input id="fleetWalk" type="number" min="0.1" max="12" step="0.1" value="4.5" required>km/h</label>
    <button id="fleetRecord" aria-haspopup="dialog">录入实耗</button>
    <button id="fleetLive" aria-haspopup="dialog">进度与延误</button>
    <button id="fleetRestart" hidden>重新规划</button>
  </div>
  <div id="fleetChange" hidden role="status"></div>`;

export const fieldDialogs = `
  <dialog id="fleetRecordDialog" class="fieldDialog" aria-labelledby="recordTitle">
    <h2 id="recordTitle">录入实际检查时间</h2>
    <p>仅填检查耗时，不含行车、停车、步行和等待。每次保存新增一条记录，按该设备最近 21 次记录的中位数估算。</p>
    <form id="recordForm">
      <label>设备编号<input id="recordDevice" type="text" list="recordIds" autocomplete="off" required placeholder="输入或选择本区编号"></label>
      <datalist id="recordIds"></datalist>
      <label>实耗分钟<input id="recordMinutes" type="number" min="0.1" max="1440" step="0.1" required placeholder="如 2.5"></label>
      <div id="recordHint" role="status"></div>
      <div class="serviceTools">
        <button type="button" id="recordCancel">取消</button>
        <button type="submit" id="recordSave">保存记录</button>
      </div>
    </form>
  </dialog>
  <dialog id="fleetLiveDialog" class="fieldDialog" aria-labelledby="liveTitle">
    <h2 id="liveTitle">进度与延误</h2>
    <p>各车按清单顺序填报，检查完成并返回车上才计入已完成。延误填本班累计额外耗时。仅在当前车队中调整剩余任务。</p>
    <form id="liveForm">
      <div class="liveGrid"><span>车号 / 清单</span><span>已完成前几台</span><span>延误（分）</span></div>
      <div id="liveRows"></div>
      <div id="liveHint" role="status"></div>
      <div class="serviceTools">
        <button type="button" id="liveCancel">取消</button>
        <button type="submit" id="liveApply">锁定进度并重排</button>
      </div>
    </form>
  </dialog>`;

const minutes = (s) => Number((s / 60).toFixed(2));
const history = (d) => d.historyCount ? "历史 " + d.historyCount + " 次 · 中位 " : "类型预估 ";
const idOf = (input) => input.value.trim().toUpperCase();

export function mountField(el, { compute, getPlan, saveRecord, refresh, reschedule }) {
  const field = el("fleetField"), parking = el("fleetParking"), walk = el("fleetWalk");
  const record = el("fleetRecordDialog"), device = el("recordDevice"), spent = el("recordMinutes");
  const live = el("fleetLiveDialog"), dialog = el("fleetDialog");
  let last, saving = false, pending, adjusting = false;

  function settings(timed) {
    const enabled = timed && field.checked;
    el("fleetFieldBar").hidden = !enabled;
    dialog.classList.toggle("fieldMode", enabled);
    if (!enabled) return {};
    if (!parking.validity.valid || !walk.validity.valid)
      return { error: "停车时间为 0 至 3600 整秒，步速为 0.1 至 12 km/h，最多一位小数。" };
    return { parkingSeconds: parking.valueAsNumber, walkSpeed: walk.valueAsNumber };
  }
  field.onchange = () => compute();
  for (const input of [parking, walk]) input.oninput = () => compute();

  // The current run is bound to its routes, device durations and coverage.
  // Route inputs stay locked until the dispatcher explicitly starts over.
  function lock(active) {
    dialog.classList.toggle("inProgress", active);
    for (const input of dialog.querySelectorAll(
      ".fleetModes button,#fleetConfig input,#fleetEdit,#fleetCars input,#fleetRadius,.fleetTools button,#fleetParking,#fleetWalk"
    )) {
      if (active && !input.disabled) {
        input.disabled = true;
        input.dataset.runLock = "1";
      } else if (!active && input.dataset.runLock) {
        input.disabled = false;
        delete input.dataset.runLock;
      }
    }
    el("fleetRestart").hidden = !active;
  }
  function canLeave() {
    return !adjusting && (!getPlan()?.timing?.progress ||
      window.confirm("离开后会清除当前车队进度和转交记录。请先导出任务单。确定继续？"));
  }
  el("fleetRestart").onclick = () => {
    if (!canLeave()) return;
    lock(false);
    refresh();
  };

  function recordInfo() {
    const plan = getPlan();
    const t = plan.targets.find((d) => d.id === idOf(device));
    const hint = el("recordHint");
    hint.textContent = t ? history(t) + minutes(t.defaultSeconds) + " 分钟" : "请选取本次计划内的设备。";
    if (plan.timing.progress) hint.textContent += " 本次执行计划已锁定，新记录用于下次规划。";
  }
  device.oninput = recordInfo;
  el("fleetRecord").onclick = () => {
    const plan = getPlan();
    if (!plan) return;
    el("recordIds").replaceChildren(...plan.targets.map((t) => new Option(t.id, t.id)));
    if (!plan.targets.some((t) => t.id === idOf(device))) device.value = "";
    spent.value = "";
    recordInfo();
    record.showModal();
    (device.value ? spent : device).focus();
  };
  el("recordCancel").onclick = () => record.close();
  record.oncancel = (event) => { if (saving) event.preventDefault(); };
  el("recordForm").onsubmit = async (event) => {
    event.preventDefault();
    const plan = getPlan();
    if (saving || !plan) return;
    const id = idOf(device), seconds = Math.round(spent.valueAsNumber * 60);
    const hint = el("recordHint");
    if (!plan.targets.some((t) => t.id === id)) {
      device.focus();
      hint.textContent = "该编号不在当前选区中。";
      return;
    }
    if (pending?.id !== id || pending.seconds !== seconds)
      pending = { id, seconds, eventId: crypto.randomUUID() };
    saving = true;
    const controls = [el("recordSave"), el("recordCancel"), device, spent];
    for (const control of controls) control.disabled = true;
    hint.textContent = "正在保存…";
    try {
      const result = await saveRecord(pending);
      if (result.id !== id || !result.historyCount || !result.serviceSeconds) throw new Error();
      pending = null;
      last = { ...result, deferred: Boolean(plan.timing.progress) };
      record.close();
      if (plan.timing.progress) render(plan);
      else refresh();
    } catch {
      hint.textContent = "未确认保存结果，请保持编号和时长不变再重试。";
    } finally {
      saving = false;
      for (const control of controls) control.disabled = false;
    }
  };

  function input(prefix, route, name, initial, maximum) {
    const item = document.createElement("input");
    item.type = "number";
    item.id = prefix + route.id;
    item.required = true;
    item.min = item.value = String(initial);
    item.max = String(maximum);
    item.step = prefix === "done" ? "1" : "0.1";
    item.setAttribute("aria-label", route.id + " 号车" + name);
    return item;
  }
  el("fleetLive").onclick = () => {
    const plan = getPlan();
    if (!plan?.routes.length) return;
    const rows = el("liveRows");
    rows.replaceChildren();
    el("liveHint").textContent = "进度和累计延误不能回退。重排后可再次填报。";
    for (const route of plan.routes) {
      const row = document.createElement("div"), label = document.createElement("b");
      row.className = "liveGrid";
      label.textContent = route.id + " / " + route.visits.length + " 台";
      row.append(label, input("done", route, "已完成台数", route.completed ?? 0, route.visits.length),
        input("delay", route, "累计延误分钟", (route.delaySeconds ?? 0) / 60, 1440));
      rows.append(row);
    }
    live.showModal();
  };
  el("liveCancel").onclick = () => live.close();
  live.oncancel = (event) => { if (adjusting) event.preventDefault(); };
  el("liveForm").onsubmit = async (event) => {
    event.preventDefault();
    const plan = getPlan();
    if (adjusting || !plan) return;
    const progress = plan.routes.map(({ id }) => ({
      id, completed: el("done" + id).valueAsNumber,
      delaySeconds: Math.round(el("delay" + id).valueAsNumber * 60),
    }));
    adjusting = true;
    el("liveHint").textContent = "正在比较调整前后的完工时间…";
    const controls = live.querySelectorAll("input,button");
    for (const control of controls) control.disabled = true;
    try {
      await reschedule(progress);
      live.close();
    } catch {
      el("liveHint").textContent = "本次调整未生效，原方案已保留。请核对进度后重试。";
    } finally {
      adjusting = false;
      for (const control of controls) control.disabled = false;
    }
  };

  function clear() {
    for (const id of ["fleetChange", "fleetTransfers", "fleetHistory"]) el(id).hidden = true;
    el("fleetLive").disabled = el("fleetRecord").disabled = true;
  }
  function render(plan) {
    const { timing: t, targets, routes } = plan;
    if (!t?.walkSpeed) return;
    const active = Boolean(t.progress);
    lock(active);
    el("fleetLive").disabled = !routes.length;
    el("fleetRecord").disabled = !targets.length;
    const n = targets.filter((d) => d.serviceSource === "history").length;
    const note = el("fleetHistory");
    note.hidden = false;
    note.textContent = "使用历史估时 " + n + " 台 · 步行按停车点至设备的直线往返距离估算";
    if (!active && last) last.deferred = false;
    if (last && targets.some((d) => d.id === last.id)) {
      note.textContent = last.id + " 已录入 · " + history(last) + minutes(last.serviceSeconds) +
        " 分钟" + (last.deferred ? "（下次规划生效）" : "") + "　｜　" + note.textContent;
    }
    if (!active) return;
    const now = (s) => finishAt(t.departure, s);
    const change = el("fleetChange");
    const count = t.progress.reduce((sum, p) => sum + p.completed, 0);
    change.hidden = false;
    change.textContent = "锁定已完成 " + count + " 台　·　转交 " + t.transfers.length + " 台　｜　末车 " +
      now(t.previousFinishSeconds) + " → " + now(t.finishSeconds);
    const log = el("fleetTransfers");
    log.hidden = !t.transfers.length;
    log.replaceChildren();
    const summary = document.createElement("summary");
    summary.textContent = "本次转交清单 · " + t.transfers.length + " 台";
    log.append(summary);
    for (const item of t.transfers) {
      const line = document.createElement("span");
      line.textContent = item.id + "　" + item.from + " → " + item.to + " 号车";
      log.append(line);
    }
    el("fleetRecommendation").textContent = t.onTime ? "重排后可按时完成" :
      plan.unassigned.length ? "仍有未分配设备" : "重排后仍超时";
    el("fleetOptions").hidden = true;
    el("fleetNote").textContent = "已完成部分保持不变。任务转交后，请通知各车并核对最新任务单。";
    el("fleetStatus").textContent = "执行中 · 仅在本页保留当前进度，请及时导出任务单。";
  }
  return { settings, clear, render, canLeave, lock };
}
