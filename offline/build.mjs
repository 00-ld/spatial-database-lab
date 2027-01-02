// Build a single local document from the public course files. No server, package install or CDN.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const asset = (name) => read("../frontend/" + name);
const imports = {};
// A data URL has no base directory. Give sibling imports stable names in the import map.
function include(name) {
  const key = "park/" + name;
  if (Object.hasOwn(imports, key)) return;
  imports[key] = "";
  const source = (name === "demo.js" ? read("demo.js") : asset(name)).replace(
    /from ["']\.(?:\.\/frontend)?\/([a-z-]+\.js)["']/g,
    (_, dependency) => {
      include(dependency);
      return 'from "park/' + dependency + '"';
    },
  );
  imports[key] = "data:text/javascript;base64," + Buffer.from(source).toString("base64");
}
include("demo.js");
const layers = {
  roads: JSON.parse(read("../data/patrol.json")),
  features: JSON.parse(read("../data/devices.geojson")).features,
  samples: JSON.parse(read("../data/flow.json")),
  raster:
    "data:image/webp;base64," +
    readFileSync(new URL("../frontend/park.webp", import.meta.url)).toString("base64"),
};
const views = [
  ["route", "index.html", "patrol.css"],
  ["field", "field.html", "style.css"],
  ["scene", "scene.html", "scene.css"],
].map(([id, page, style]) => {
  const markup = asset(page).match(/<main\b[\s\S]*?<\/main>/)?.[0];
  if (!markup) throw Error("Missing view " + page);
  const css = asset(style).replace(/@import url\("\.(?:\.\/frontend)?\/([a-z-]+\.css)"\);/g, (_, name) =>
    asset(name),
  );
  return (
    '<template id="' +
    id +
    'Template"><style>' +
    css +
    "</style>" +
    markup.replace('href="./spatial/park.webp"', "") +
    "</template>"
  );
});
const html = read("shell.html")
  .replace("<!--views-->", () => views.join("\n"))
  .replace('{"imports":{}}', () => JSON.stringify({ imports }))
  .replace('{"samples":[]}', () => JSON.stringify(layers).replaceAll("<", "\\u003c"));
const out = new URL("../results/share/", import.meta.url);
mkdirSync(out, { recursive: true });
writeFileSync(new URL("化工园区空间管理系统.html", out), html);
