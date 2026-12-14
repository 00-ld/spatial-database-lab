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
  byId("notice").textContent = message;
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
const isPark = new URLSearchParams(location.search).get("park") === "1";
if (isPark) {
  const back = element("back", HTMLAnchorElement);
  back.href = "/#/screen";
  back.textContent = "← 返回三维园区";
}

function start() {
  let isSetup = false,
    isAdmin = false,
    selectedId = 0,
    page = 1,
    version = 0,
    applied = { keyword: "", status: "" };
  const size = 10;
  function clearSession() {
    localStorage.removeItem("TOKEN");
    version++;
    isAdmin = false;
    selectedId = 0;
    byId("rows").replaceChildren();
    byId("identity").textContent = "";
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
      showAccess(false);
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
    show("directory", false);
    show("welcome", true);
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
  function renderRows(employees) {
    const table = element("rows", HTMLTableSectionElement);
    table.replaceChildren();
    if (!employees.length) {
      const cell = table.insertRow().insertCell();
      cell.colSpan = isAdmin ? 7 : 5;
      cell.textContent = "暂无匹配员工";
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
      row.cells[3].className =
        emp.status === "在岗"
          ? "active"
          : emp.status === "休假"
            ? "leave"
            : "off";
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
  async function loadPage(targetPage) {
    const ticket = ++version;
    const result = await request("/api/employee/page", "GET", undefined, {
      ...applied,
      page: String(targetPage),
      size: String(size),
    });
    if (ticket !== version) return;
    const pages = Math.max(1, Math.ceil(result.counts.total / size));
    if (targetPage > pages) return loadPage(pages);
    page = targetPage;
    for (const key of ["total", "present", "onLeave", "departed"])
      byId(key).textContent = result.counts[key];
    renderRows(result.rows);
    byId("pagination").textContent =
      `第 ${page} / ${pages} 页 · 共 ${result.counts.total} 人`;
    button("prev").disabled = page === 1;
    button("next").disabled = page >= pages;
  }
  async function enterDirectory() {
    const user = await request("/api/auth/me");
    isAdmin = user.role === "admin";
    byId("identity").textContent =
      user.username + (isAdmin ? " · 管理员" : " · 普通用户");
    byId("scope").textContent = isAdmin
      ? "维护员工档案、在岗状态和普通登录账号"
      : "只读访问 · 联系电话和个人信息已隐藏";
    for (const id of ["contact", "operations", "add", "addAccount"])
      show(id, isAdmin);
    show("welcome", false);
    show("logout", true);
    show("directory", true);
    resetSearch();
    note("");
    await loadPage(1);
  }
  function guard(operation) {
    return async (event) => {
      event.preventDefault();
      const target = event.currentTarget;
      const submit =
        target instanceof HTMLFormElement
          ? target.querySelector("button.primary,button.danger")
          : target;
      if (submit?.disabled) return;
      if (submit) submit.disabled = true;
      note("");
      try {
        await operation();
      } catch (error) {
        const alert = target.querySelector('[role="alert"]');
        const message =
          error instanceof Error ? error.message : "操作失败，请重试";
        if (alert && target.closest("dialog[open]"))
          alert.textContent = message;
        else note(message, true);
      } finally {
        if (submit) submit.disabled = false;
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
    if (
      isPark &&
      new URLSearchParams(location.search).get("return") === "screen"
    ) {
      location.replace("/#/screen");
      return;
    }
    await enterDirectory();
  });
  button("logout").onclick = guard(async () => {
    await request("/api/auth/logout", "POST");
    clearSession();
    showAccess(false);
    note("已退出登录");
  });
  button("add").onclick = () => openEditor(null);
  button("addAccount").onclick = () => dialog("provision").showModal();
  for (const modal of document.querySelectorAll("dialog")) {
    modal
      .querySelector("[data-close]")
      .addEventListener("click", () => modal.close());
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
      keyword: field(filters, "keyword").value.trim(),
      status: field(filters, "status").value,
    };
    await loadPage(1);
  });
  function resetSearch() {
    applied = { keyword: "", status: "" };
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
    if (localStorage.getItem("TOKEN")) await enterDirectory();
    else {
      showAccess(await request("/api/auth/setup"));
      note("");
    }
  }
  init().catch((error) => note(error.message, true));
}
start();
