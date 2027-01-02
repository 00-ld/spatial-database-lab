"use strict";
function startLogin() {
  const form = document.getElementById("access");
  const submit = document.getElementById("submitAccess");
  const retry = document.getElementById("retry");
  const title = document.getElementById("authTitle");
  const hint = document.getElementById("authHint");
  const alertBox = document.getElementById("error");
  if (
    !(
      form instanceof HTMLFormElement &&
      submit instanceof HTMLButtonElement &&
      retry instanceof HTMLButtonElement
    )
  )
    throw new Error("登录页面未就绪");
  const input = (name) => {
    const field = form.elements.namedItem(name);
    if (!(field instanceof HTMLInputElement))
      throw new Error("登录表单缺少输入项");
    return field;
  };
  const username = input("username"),
    password = input("password"),
    confirm = input("confirm");
  for (const toggle of document.querySelectorAll("button.eye")) {
    const field =
      toggle.getAttribute("aria-controls") === "confirm" ? confirm : password;
    toggle.addEventListener("click", () => {
      const isVisible = field.type === "password";
      field.type = isVisible ? "text" : "password";
      toggle.setAttribute("aria-pressed", String(isVisible));
      toggle.setAttribute(
        "aria-label",
        (isVisible ? "隐藏" : "显示") +
          (field === confirm ? "确认密码" : "密码"),
      );
    });
  }
  const isPark = location.port === "5173";
  const destination = new URL("./index.html", location.href);
  if (isPark) destination.searchParams.set("park", "1");
  const pages = new Set([
    "desk",
    "flow",
    "devices",
    "scene",
    "people",
    "teams",
    "accounts",
    "field",
  ]);
  const key = location.hash.slice(1);
  destination.hash = pages.has(key) ? key : "desk";
  let isSetup = false;
  const auth = async (path, body = undefined) => {
    const headers = new Headers();
    if (body) headers.set("Content-Type", "application/json");
    if (body && path === "/api/auth/setup")
      headers.set("X-Park-Action", "setup");
    const response = await fetch(path, {
      method: body ? "POST" : "GET",
      headers,
      cache: "no-store",
      signal: AbortSignal.timeout(15000),
      body: body ? JSON.stringify(body) : undefined,
    });
    if (!response.headers.get("content-type")?.includes("application/json"))
      throw new Error("无法连接登录服务，请稍后重试。");
    const result = await response.json();
    if (!response.ok || result.code !== 200)
      throw new Error(result.message || "请求失败，请重试。");
    return result.data;
  };
  function configure(setup) {
    isSetup = setup;
    title.textContent = setup ? "创建首位管理员" : "账号登录";
    document.title = title.textContent + " · 化工园区空间管理系统";
    hint.textContent = setup
      ? "首次使用，请设置管理员账号和密码。"
      : "请使用园区账号登录。";
    username.minLength = setup ? 5 : 1;
    username.maxLength = setup ? 40 : 64;
    if (setup) username.pattern = "[a-zA-Z0-9_.\\-]{5,40}";
    else username.removeAttribute("pattern");
    username.placeholder = setup ? "5–40 位字母、数字或 _ . -" : "请输入账号";
    password.minLength = setup ? 10 : 1;
    password.placeholder = setup ? "至少 10 位密码" : "请输入密码";
    password.autocomplete = setup ? "new-password" : "current-password";
    document.getElementById("confirmLabel").hidden = !setup;
    confirm.disabled = !setup;
    confirm.required = setup;
    submit.textContent = setup ? "创建管理员并登录" : "登录";
    form.hidden = false;
  }
  const load = async () => {
    retry.hidden = true;
    alertBox.textContent = "";
    form.hidden = true;
    try {
      const setup = await auth("/api/auth/setup");
      if (typeof setup !== "boolean") throw new Error("登录状态无效");
      configure(setup);
    } catch {
      title.textContent = "暂时无法登录";
      hint.textContent = "暂时无法连接账号服务，请稍后重试。";
      retry.hidden = false;
    }
  };
  retry.onclick = load;
  form.onsubmit = async (event) => {
    event.preventDefault();
    if (submit.disabled) return;
    submit.disabled = true;
    alertBox.textContent = "";
    try {
      const values = {
        username: username.value.trim(),
        password: password.value,
      };
      if (isSetup) {
        if (values.password !== confirm.value)
          throw new Error("两次输入的密码不一致");
        await auth("/api/auth/setup", values);
        configure(false);
      }
      const session = await auth("/api/auth/login", values);
      if (typeof session !== "string" || !session)
        throw new Error("未能建立登录会话，请重试。");
      localStorage.setItem("TOKEN", session);
      form.reset();
      location.replace(destination.href);
    } catch (error) {
      alertBox.textContent =
        error instanceof Error && error.name === "Error"
          ? error.message
          : "登录服务暂不可用，请稍后重试。";
    } finally {
      submit.disabled = false;
    }
  };
  window.addEventListener("pageshow", (event) => {
    if (event.persisted) location.reload();
  });
  window.addEventListener("storage", (event) => {
    if (event.key === "TOKEN" && event.newValue)
      location.replace(destination.href);
  });
  void load();
}
startLogin();
