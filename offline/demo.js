import { createSnapshot } from "../frontend/snapshot.js";
import { mountPatrol } from "../frontend/patrol.js";
import { mountFlow } from "../frontend/app.js";
import { mountSceneView } from "../frontend/scene.js";

async function openDemo() {
  const { roads, features, samples, raster } = JSON.parse(document.getElementById("layers").textContent);
  const snapshot = createSnapshot(roads, features, samples);
  const image = new Image();
  image.src = raster;
  await image.decode();
  const buttons = document.querySelectorAll("button[data-view]");
  const message = document.getElementById("message");
  const views = new Map();
  for (const id of ["route", "field", "scene"]) {
    const host = document.getElementById(id);
    const root = host.attachShadow({ mode: "open" });
    const template = document.getElementById(id + "Template");
    if (!(template instanceof HTMLTemplateElement)) throw Error("缺少页面模板");
    root.append(template.content.cloneNode(true));
    views.set(id, { host, root });
  }
  function switchView(id) {
    for (const [key, view] of views) view.host.hidden = key !== id;
    for (const button of buttons)
      button.setAttribute("aria-pressed", String(button.getAttribute("data-view") === id));
  }
  switchView("route");
  const route = views.get("route").root;
  route.getElementById("patrol").hidden = false;
  route.querySelector("#park image").setAttribute("href", raster);
  const rules = document.createElement("style");
  rules.textContent =
    "#chooseRequired,#openFleet,#quickForm,#findGaps{display:none!important}@media(max-width:560px){header>div:last-child{grid-template-columns:repeat(3,minmax(0,1fr))}}";
  route.append(rules);
  await mountPatrol(route, async () => roads, snapshot.coverage, snapshot.schedule);
  await mountFlow(views.get("field").root, location.href, async (url) =>
    snapshot.flow(Number(url.searchParams.get("frame")), Number(url.searchParams.get("height"))),
  );
  await mountSceneView(views.get("scene").root, image, snapshot.scene);
  for (const button of buttons)
    button.addEventListener("click", () => switchView(button.getAttribute("data-view")));
  message.hidden = true;
}
openDemo().catch((error) => {
  document.getElementById("message").textContent =
    "演示文件加载失败，请重新解压并用新版浏览器打开。" + error.message;
});
