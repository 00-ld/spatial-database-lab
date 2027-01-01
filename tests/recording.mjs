// Only invoked after successful authentication. Never record the login form.
import { mkdir, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

export async function recordDispatch(page) {
  if (process.env.PARK_CAPTURE !== "1") return async () => {};
  const dir = fileURLToPath(new URL("../results/recording/", import.meta.url));
  await mkdir(dir, { recursive: true });
  const cdp = await page.context().newCDPSession(page);
  const frames = [], writes = [];
  let chapter = "start";
  cdp.on("Page.screencastFrame", ({ data, sessionId, metadata }) => {
    const name = String(frames.length).padStart(5, "0") + ".jpg";
    frames.push({ chapter, name, time: metadata.timestamp });
    writes.push(writeFile(dir + name, Buffer.from(data, "base64")));
    void cdp.send("Page.screencastFrameAck", { sessionId }).catch(() => {});
  });
  await cdp.send("Page.startScreencast", {
    format: "jpeg", quality: 87, maxWidth: 1800, maxHeight: 1175, everyNthFrame: 1,
  });
  return async (name, target) => {
    chapter = name;
    if (target) {
      const b = await target.boundingBox();
      if (b) await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 8 });
    }
    await page.waitForTimeout(320);
    await page.screenshot({ path: dir + name + ".png" });
    if (name === "end") {
      await cdp.send("Page.stopScreencast");
      await Promise.all(writes);
      await writeFile(dir + "frames.json", JSON.stringify(frames));
      console.log("Recorded dispatch frames:", frames.length);
      await cdp.detach();
    }
  };
}
