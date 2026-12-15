"use strict";

/** @template {HTMLElement} T
 * @param {string} id
 * @param {{new(): T}} kind
 * @returns {T}
 */
function element(id, kind) {
  const el = document.getElementById(id);
  if (!(el instanceof kind)) throw new Error("页面组件加载失败");
  return el;
}
const byId = (id) => element(id, HTMLElement);
const getForm = (id) => element(id, HTMLFormElement);
const button = (id) => element(id, HTMLButtonElement);
const dialog = (id) => element(id, HTMLDialogElement);
function show(id, visible) {
  byId(id).hidden = !visible;
}
function note(message, isError = false) {
  const node = byId("notice");
  node.textContent = message;
  if (message && !isError)
    window.setTimeout(() => {
      if (node.textContent === message) node.textContent = "";
    }, 3500);
  byId("notice").classList.toggle("error", isError);
}
function field(form, name) {
  const el = form.elements.namedItem(name);
  if (!(el instanceof HTMLInputElement || el instanceof HTMLSelectElement))
    throw new Error("缺少输入项");
  return el;
}
function readValues(form) {
  return Object.fromEntries(
    [...new FormData(form)].map(([key, val]) => [key, String(val)]),
  );
}
const loginForm = getForm("access");
const filters = getForm("filters");
const profile = getForm("profile");
const account = getForm("account");
const isPark =
  location.port === "5173" &&
  new URLSearchParams(location.search).get("park") === "1";
const links = Array.from(document.querySelectorAll("nav a[data-page]"));
const labels = new Map(
  links.map((link) => [link.getAttribute("data-page"), link.textContent]),
);
labels.set("user", "账号登录");
const spatial = byId("spatial");

const mapOrigin = "http://localhost:8765";
const sceneLink = document.querySelector('[data-page="scene"]');
if (sceneLink instanceof HTMLElement) sceneLink.hidden = !isPark;
function currentPage() {
  const key = location.hash.slice(1);
  if (key === "scene" && !isPark) return "map";
  return labels.has(key) ? key : isPark ? "map" : "people";
}

function start() {
  let isSetup = false,
    isAdmin = false,
    selectedId = 0,
    page = 1,
    version = 0,
    applied = { keyword: "", status: "", department: "" };
  const size = 10;
  let isSignedIn = false;
  const pages = { teams: 1, accounts: 1 };
  let mapReady, pendingMapPoint;
  const root = spatial.attachShadow({ mode: "open" });
  async function mountMap() {
    const [template, modules] = await Promise.all([
      fetch("./spatial/index.html", { signal: AbortSignal.timeout(8000) }),
      import("./spatial/app.js"),
    ]);
    if (!template.ok) throw new Error("缺少空间查询组件");
    const fragment = new DOMParser().parseFromString(
      await template.text(),
      "text/html",
    );
    const panel = fragment.querySelector("main");
    const drawer = fragment.querySelector("dialog");
    if (!panel || !drawer) throw new Error("地图组件未就绪");
    const style = document.createElement("link");
    style.rel = "stylesheet";
    style.href = "./spatial/style.css";
    panel.querySelector("#park").setAttribute("href", "./spatial/park.webp");
    root.replaceChildren(
      style,
      document.importNode(panel, true),
      document.importNode(drawer, true),
    );
    show("mapWait", false);
    show("spatial", true);
    const initialPoint = pendingMapPoint;
    pendingMapPoint = undefined;
    return modules.mountInspection(root, mapOrigin, initialPoint);
  }
  async function loadMap(point = null) {
    if (point) pendingMapPoint = point;
    const task = (mapReady ??= mountMap());
    try {
      const inspect = await task;
      const latest = pendingMapPoint;
      pendingMapPoint = undefined;
      if (latest) inspect(latest);
    } catch (error) {
      if (task !== mapReady) return;
      mapReady = undefined;
      show("mapWait", true);
      show("spatial", false);
      byId("mapWait").querySelector("h2").textContent = "地图加载失败，请重试";
      note(error.message, true);
    }
  }
  window.addEventListener("park:pick", (event) => {
    if (!isPark || !(event instanceof CustomEvent)) return;
    const { x, y } = event.detail;
    if (Number.isFinite(x) && Number.isFinite(y)) {
      location.hash = "map";
      loadMap({ x, y });
    }
  });
  button("retryMap").onclick = () => loadMap();
  function clearSession() {
    localStorage.removeItem("TOKEN");
    window.dispatchEvent(new Event("park:session"));
    version++;
    isAdmin = false;
    isSignedIn = false;
    show("signIn", true);
    show("business", false);
    byId("teamsRows").replaceChildren();
    byId("accountsRows").replaceChildren();
    document.querySelector('[data-page="accounts"]').setAttribute("hidden", "");
    selectedId = 0;
    byId("rows").replaceChildren();
    byId("identity").textContent = "访客";
    show("directory", false);
    show("logout", false);
    for (const modal of document.querySelectorAll("dialog[open]"))
      if (modal instanceof HTMLDialogElement) modal.close();
  }
  async function request(
    path,
    method = "GET",
    body = undefined,
    params = undefined,
  ) {
    const url = new URL(path, location.origin);
    if (params) url.search = new URLSearchParams(params).toString();
    const headers = new Headers();
    const token = localStorage.getItem("TOKEN");
    if (token) headers.set("token", token);
    if (body) headers.set("Content-Type", "application/json");
    if (path === "/api/auth/setup" && method === "POST")
      headers.set("X-Park-Action", "setup");
    const response = await fetch(url, {
      method,
      headers,
      body: body ? JSON.stringify(body) : undefined,
      cache: "no-store",
      signal: AbortSignal.timeout(15000),
    });
    if (!response.headers.get("content-type")?.includes("application/json"))
      throw new Error("无法读取接口响应，请检查本机后端");
    const result = await response.json();
    if (
      response.status === 401 &&
      token &&
      token === localStorage.getItem("TOKEN")
    ) {
      clearSession();
      if (!["map", "docs", "scene"].includes(currentPage())) showAccess(false);
      if (path === "/api/auth/logout") return;
      throw new Error("登录已失效，请重新登录");
    }
    if (!response.ok || result.code !== 200)
      throw new Error(result.message || "请求未完成");
    return result.data;
  }
  function showAccess(setup) {
    isSetup = setup;
    loginForm.reset();
    loginForm.querySelector('[role="alert"]').textContent = "";
    show("directory", false);
    show("business", false);
    show("welcome", true);
    show("signIn", false);
    byId("authTitle").textContent = setup ? "创建首位管理员" : "登录园区";
    byId("authHint").textContent = setup
      ? "本机首次使用。账号为 5 至 40 位字母、数字、点、下划线或短横线。请设置至少 10 位密码。"
      : "使用管理员开通的账号登录。";
    show("confirmLabel", setup);
    const confirm = field(loginForm, "confirm");
    confirm.disabled = !setup;
    confirm.required = setup;
    const secret = field(loginForm, "password");
    secret.setAttribute("minlength", setup ? "10" : "1");
    secret.setAttribute(
      "autocomplete",
      setup ? "new-password" : "current-password",
    );
    byId("submitAccess").textContent = setup ? "创建管理员并登录" : "登录";
  }
  function openEditor(employee) {
    selectedId = employee?.id ?? 0;
    profile.reset();
    byId("editorTitle").textContent = employee ? "编辑员工" : "新增员工";
    if (employee)
      for (const name of [
        "employeeNo",
        "name",
        "gender",
        "age",
        "department",
        "jobDesc",
        "phone",
        "status",
      ])
        field(profile, name).value = employee[name] ?? "";
    dialog("editor").showModal();
  }
  function action(title, handler, isDanger = false) {
    const el = document.createElement("button");
    el.type = "button";
    el.textContent = title;
    el.onclick = handler;
    if (isDanger) el.className = "danger";
    return el;
  }
  function renderMessage(table, columns, message, title, handler) {
    table.replaceChildren();
    const cell = table.insertRow().insertCell();
    cell.colSpan = columns;
    cell.textContent = message;
    if (title) cell.append(action(title, handler));
  }
  async function readTable(table, columns, ticket, read, retry) {
    note("");
    table.setAttribute("aria-busy", "true");
    table.inert = true;
    try {
      return await read();
    } catch (error) {
      if (ticket !== version) return;
      renderMessage(
        table,
        columns,
        "列表读取失败，请检查连接。",
        "重试",
        retry,
      );
      throw error;
    } finally {
      if (ticket === version) {
        table.removeAttribute("aria-busy");
        table.inert = false;
      }
    }
  }
  function renderRows(employees) {
    const table = element("rows", HTMLTableSectionElement);
    table.replaceChildren();
    if (!employees.length) {
      const filtered = applied.keyword || applied.department || applied.status;
      renderMessage(
        table,
        isAdmin ? 7 : 5,
        filtered ? "没有符合筛选条件的员工。" : "还没有员工档案。",
        filtered ? "清空筛选" : isAdmin ? "新增员工" : "刷新名单",
        () =>
          filtered
            ? filters.reset()
            : isAdmin
              ? openEditor(null)
              : filters.requestSubmit(),
      );
    }
    for (const emp of employees) {
      const row = table.insertRow();
      for (const value of [
        emp.employeeNo,
        emp.name,
        emp.department,
        emp.status,
        emp.jobDesc,
      ])
        row.insertCell().textContent = value ?? "—";
      const badge = document.createElement("span");
      badge.textContent = row.cells[3].textContent;
      row.cells[3].replaceChildren(badge);
      badge.className =
        emp.status === "在岗"
          ? "active"
          : emp.status === "休假"
            ? "leave"
            : "off";
      badge.classList.add("badge");
      if (isAdmin) {
        row.insertCell().textContent = emp.phone ?? "—";
        row.insertCell().append(
          action("编辑", () => openEditor(emp)),
          action(
            "删除",
            () => {
              selectedId = emp.id;
              byId("warning").textContent =
                `将删除 ${emp.name}（工号 ${emp.employeeNo}）的员工档案，无法撤销。登录账号不受影响。`;
              dialog("confirmation").showModal();
            },
            true,
          ),
        );
      }
    }
  }
  function titleCells(table) {
    for (const cell of table.querySelectorAll("td:not([colspan])")) {
      if (!cell.childElementCount) cell.title = cell.textContent;
    }
  }
  async function loadPage(targetPage) {
    const ticket = ++version;
    const result = await readTable(
      element("rows", HTMLTableSectionElement),
      isAdmin ? 7 : 5,
      ticket,
      () =>
        request("/api/employee/page", "GET", undefined, {
          ...applied,
          page: String(targetPage),
          size: String(size),
        }),
      () => loadPage(targetPage).catch((error) => note(error.message, true)),
    );
    if (ticket !== version) return;
    const pages = Math.max(1, Math.ceil(result.counts.total / size));
    if (targetPage > pages) return loadPage(pages);
    page = targetPage;
    for (const key of ["total", "present", "onLeave", "departed"])
      byId(key).textContent = result.counts[key];
    renderRows(result.rows);
    titleCells(byId("rows"));
    byId("pagination").textContent =
      `第 ${page} / ${pages} 页 · 共 ${result.counts.total} 人`;
    button("prev").disabled = page === 1;
    button("next").disabled = page >= pages;
  }
  async function enterDirectory() {
    const user = await request("/api/auth/me");
    isSignedIn = true;
    isAdmin = user.role === "admin";
    byId("identity").textContent =
      user.username + (isAdmin ? " · 管理员" : " · 普通用户");
    document
      .querySelector('[data-page="accounts"]')
      .toggleAttribute("hidden", !isAdmin);
    for (const id of ["contact", "operations"]) show(id, isAdmin);
    show("logout", true);
    show("signIn", false);
  }
  async function loadGroup(key, target) {
    const ticket = ++version;
    const teams = key === "teams";
    const list = await readTable(
      element(key + "Rows", HTMLTableSectionElement),
      teams ? 7 : 3,
      ticket,
      () =>
        request(
          teams ? "/api/employee/departments" : "/api/auth/accounts",
          "GET",
          undefined,
          { page: String(target) },
        ),
      () => loadGroup(key, target).catch((error) => note(error.message, true)),
    );
    if (ticket !== version) return;
    if (!list.length && target > 1) return loadGroup(key, target - 1);
    pages[key] = target;
    const body = element(key + "Rows", HTMLTableSectionElement);
    body.replaceChildren();
    if (!list.length) {
      renderMessage(
        body,
        teams ? 7 : 3,
        teams ? "暂无可统计的部门。" : "当前没有可显示的账号。",
        teams ? "查看员工" : "刷新账号",
        () => {
          if (teams) location.hash = "people";
          else navigate().catch((error) => note(error.message, true));
        },
      );
    }
    for (const item of list.slice(0, 10)) {
      const row = body.insertRow();
      if (teams) {
        for (const value of [
          item.name,
          item.total,
          item.present,
          item.onLeave,
          item.departed,
        ])
          row.insertCell().textContent = value;
        const meter = document.createElement("progress");
        meter.max = item.total;
        meter.value = item.present;
        meter.setAttribute("aria-label", "在岗占比");
        row
          .insertCell()
          .append(
            meter,
            " " + Math.round((item.present / item.total) * 100) + "%",
          );
        row.insertCell().append(
          action("查看员工", () => {
            resetSearch();
            applied.department = item.name;
            page = 1;
            location.hash = "people";
          }),
        );
      } else {
        const admin = item.role === "admin";
        for (const value of [
          item.username,
          admin ? "管理员" : "普通用户",
          admin ? "查询与维护" : "仅查询，隐藏个人信息",
        ])
          row.insertCell().textContent = value;
      }
    }
    titleCells(body);
    byId(key + "Page").textContent = "第 " + target + " 页";
    button(key + "Prev").disabled = target === 1;
    button(key + "Next").disabled = list.length <= 10;
  }
  for (const key of ["teams", "accounts"]) {
    for (const [suffix, step] of [
      ["Prev", -1],
      ["Next", 1],
    ]) {
      button(key + suffix).onclick = () =>
        loadGroup(key, pages[key] + Number(step)).catch((error) =>
          note(error.message, true),
        );
    }
  }
  async function navigate() {
    const ticket = ++version;
    let key = currentPage();
    if (
      (key === "user" && isSignedIn) ||
      (key === "accounts" && isSignedIn && !isAdmin)
    ) {
      history.replaceState(null, "", "#people");
      key = "people";
    }
    note("");
    show("accessState", false);
    for (const link of links) {
      if (link.getAttribute("data-page") === key)
        link.setAttribute("aria-current", "page");
      else link.removeAttribute("aria-current");
    }
    const activeLink = links.find((link) => link.hasAttribute("aria-current"));
    activeLink?.scrollIntoView({ block: "nearest", inline: "nearest" });
    document.title = labels.get(key) + " · 化工园区管理系统";
    byId("pageName").textContent = labels.get(key);
    show("mapView", key === "map");
    show("sceneView", key === "scene");
    show("design", key === "docs");
    show("signIn", !isSignedIn);
    show("welcome", false);
    show("business", false);
    if (key === "map") {
      await loadMap();
      return;
    }
    if (key === "scene") {
      window.dispatchEvent(new Event("park:scene"));
      window.dispatchEvent(new Event("resize"));
      return;
    }
    if (key === "docs") return;
    if (!isSignedIn) {
      const state = byId("accessState");
      state.classList.remove("error");
      state.setAttribute("aria-busy", "true");
      show("accessState", true);
      show("retryAccess", false);
      byId("accessMessage").textContent = "正在连接人员服务…";
      try {
        const setup = await request("/api/auth/setup");
        if (ticket !== version) return;
        show("accessState", false);
        showAccess(setup);
      } catch (error) {
        if (ticket !== version) return;
        state.classList.add("error");
        byId("accessMessage").textContent =
          "人员服务连接失败，请检查本机服务后重试。";
        show("retryAccess", true);
        throw error;
      } finally {
        if (ticket === version) state.removeAttribute("aria-busy");
      }
      return;
    }
    show("business", true);
    show("directory", key === "people");
    show("teams", key === "teams");
    show("accounts", key === "accounts");
    show("add", isAdmin && key === "people");
    show("addAccount", isAdmin && key === "accounts");
    byId("businessTitle").textContent =
      key === "teams"
        ? "部门在岗分布"
        : key === "accounts"
          ? "登录账号"
          : "员工名册";
    byId("scope").textContent =
      key === "teams"
        ? "按部门汇总员工档案，点击查看员工可核对名单。"
        : key === "accounts"
          ? "账号决定访问权限，与员工档案分开管理。"
          : isAdmin
            ? "维护人员资料、岗位和在岗状态。"
            : "只读访问，已隐藏个人联系方式、性别和年龄。";
    if (key === "people") {
      syncDepartment();
      await loadPage(page);
    } else await loadGroup(key, pages[key]);
  }
  button("retryAccess").onclick = () =>
    navigate().catch((error) => note(error.message, true));
  function syncDepartment() {
    show("filterDept", !!applied.department);
    byId("filterDept").textContent = applied.department + " ×";
  }
  button("filterDept").onclick = () => {
    applied.department = "";
    syncDepartment();
    filters.requestSubmit();
  };
  function guard(operation) {
    return async (event) => {
      event.preventDefault();
      const target = event.currentTarget;
      const submit =
        target instanceof HTMLFormElement
          ? target.querySelector("button.primary,button.danger")
          : target;
      if (submit?.disabled) return;
      if (submit) {
        submit.disabled = true;
        submit.setAttribute("aria-busy", "true");
      }
      const alert = target.querySelector('[role="alert"]');
      if (alert) alert.textContent = "";
      note("");
      try {
        await operation();
      } catch (error) {
        const message =
          error instanceof Error ? error.message : "操作失败，请重试";
        if (
          alert &&
          (target.closest("dialog[open]") ||
            (target === loginForm && !byId("welcome").hidden))
        )
          alert.textContent = message;
        else note(message, true);
      } finally {
        if (submit) {
          submit.disabled = false;
          submit.removeAttribute("aria-busy");
        }
      }
    };
  }
  loginForm.onsubmit = guard(async () => {
    const { username, password, confirm } = readValues(loginForm);
    const input = { username: username.trim(), password };
    if (isSetup) {
      if (password !== confirm) throw new Error("两次输入的密码不一致");
      await request("/api/auth/setup", "POST", input);
      showAccess(false);
    }
    const token = await request("/api/auth/login", "POST", input);
    loginForm.reset();
    localStorage.setItem("TOKEN", token);
    window.dispatchEvent(new Event("park:session"));
    await enterDirectory();
    await navigate();
  });
  button("logout").onclick = guard(async () => {
    await request("/api/auth/logout", "POST");
    clearSession();
    resetSearch();
    page = 1;
    pages.teams = pages.accounts = 1;

    history.replaceState(null, "", "#user");
    await navigate();
    note("已退出登录");
  });
  button("add").onclick = () => openEditor(null);
  button("addAccount").onclick = () => dialog("provision").showModal();
  for (const modal of document.querySelectorAll("dialog")) {
    modal
      .querySelector("[data-close]")
      .addEventListener("click", () => modal.close());
    modal.addEventListener("click", (event) => {
      if (event.target !== modal || modal.querySelector("[aria-busy=true]"))
        return;
      const bounds = modal.getBoundingClientRect();
      if (
        event.clientX < bounds.left ||
        event.clientX > bounds.right ||
        event.clientY < bounds.top ||
        event.clientY > bounds.bottom
      )
        modal.close();
    });
    modal.onclose = () => {
      modal.querySelector("form").reset();
      modal.querySelector('[role="alert"]').textContent = "";
    };
  }
  account.onsubmit = guard(async () => {
    const { username, password } = readValues(account);
    await request("/api/auth/register", "POST", {
      username: username.trim(),
      password,
    });
    dialog("provision").close();
    await loadGroup("accounts", 1);
    note("普通账号已开通");
  });
  function employeePath() {
    if (!Number.isSafeInteger(selectedId) || selectedId <= 0)
      throw new Error("未选择有效员工");
    return new URL(
      String(selectedId),
      new URL("/api/employee/", location.origin),
    ).pathname;
  }
  async function refreshAfterWrite(targetPage) {
    try {
      await loadPage(targetPage);
    } catch (error) {
      throw new Error("修改已保存，请刷新列表。" + error.message);
    }
  }
  profile.onsubmit = guard(async () => {
    const values = readValues(profile);
    const input = Object.fromEntries(
      Object.entries(values).map(([key, value]) => [
        key,
        ["age", "gender", "employeeNo"].includes(key)
          ? Number(value)
          : value.trim(),
      ]),
    );
    const editing = selectedId > 0;
    await request(
      editing ? employeePath() : "/api/employee",
      editing ? "PUT" : "POST",
      input,
    );
    dialog("editor").close();
    if (!editing) resetSearch();
    await refreshAfterWrite(editing ? page : 1);
    note("员工档案已保存");
  });
  getForm("remove").onsubmit = guard(async () => {
    await request(employeePath(), "DELETE");
    dialog("confirmation").close();
    await refreshAfterWrite(page);
    note("员工档案已删除");
  });
  filters.onsubmit = guard(async () => {
    applied = {
      department: applied.department,
      keyword: field(filters, "keyword").value.trim(),
      status: field(filters, "status").value,
    };
    await loadPage(1);
  });
  function resetSearch() {
    applied = { keyword: "", status: "", department: "" };
    syncDepartment();
    field(filters, "keyword").value = "";
    field(filters, "status").value = "";
  }
  filters.onreset = () => {
    resetSearch();
    if (page !== 1 || byId("rows").childElementCount)
      loadPage(1).catch((error) => note(error.message, true));
  };
  button("prev").onclick = () =>
    loadPage(page - 1).catch((error) => note(error.message, true));
  button("next").onclick = () =>
    loadPage(page + 1).catch((error) => note(error.message, true));
  window.addEventListener("storage", (event) => {
    if (!event.key || event.key === "TOKEN") location.reload();
  });
  window.addEventListener("pageshow", (event) => {
    if (event.persisted) location.reload();
  });
  async function init() {
    window.addEventListener("hashchange", () =>
      navigate().catch((error) => note(error.message, true)),
    );
    if (localStorage.getItem("TOKEN")) {
      try {
        await enterDirectory();
      } catch (error) {
        if (localStorage.getItem("TOKEN")) {
          await navigate();
          note(error.message, true);
          return;
        }
      }
    }
    await navigate();
  }
  init().catch((error) => note(error.message, true));
}
start();
