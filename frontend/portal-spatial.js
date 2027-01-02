// The road graph belongs to the portal build. Never gate the map on a second listener.
export function createSpatialReader(token, checkResponse, onSnapshot, transport = fetch) {
  let graph, snapshot;
  async function readFile(path, requiresLogin) {
    const response = await transport(path, {
      headers: requiresLogin ? { token } : {},
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(10000),
    });
    checkResponse(response);
    if (!response.ok || !response.headers.get("content-type")?.includes("application/json"))
      throw new Error("缺少园区数据，请重新解压完整包后启动。");
    return response.json();
  }
  function roads() {
    graph ??= readFile("./spatial/patrol.json", false).catch((error) => {
      graph = undefined;
      throw error;
    });
    return graph;
  }
  async function samples() {
    const [{ createSnapshot }, network, devices, frames] = await Promise.all([
      import("./snapshot.js"),
      roads(),
      readFile("/api/samples/devices", true),
      readFile("/api/samples/flow", true),
    ]);
    return createSnapshot(network, devices.features, frames);
  }
  async function read(url, signal, localQuery) {
    signal?.throwIfAborted();
    let response;
    try {
      response = await transport(url, {
        headers: { token },
        cache: "no-store",
        redirect: "error",
        signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(15000)]) : AbortSignal.timeout(15000),
      });
    } catch (error) {
      signal?.throwIfAborted();
      if (!(error instanceof TypeError) && error.name !== "TimeoutError") throw error;
    }
    if (response) {
      checkResponse(response);
      if (response.ok) {
        const live = await response.json();
        signal?.throwIfAborted();
        onSnapshot(false);
        return live;
      }
      if (![502, 503, 504].includes(response.status))
        throw new Error("空间查询失败，请检查查询条件或服务状态");
    }
    signal?.throwIfAborted();
    snapshot ??= samples().catch((error) => {
      snapshot = undefined;
      throw error;
    });
    const data = await snapshot;
    signal?.throwIfAborted();
    const result = localQuery(data);
    onSnapshot(true);
    return result;
  }
  return { roads, read };
}
