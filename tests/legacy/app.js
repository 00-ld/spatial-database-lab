// Every surface uses the same complete, server-keyed result. Do not round to group.
export function inspectionGroups(result) {
  const groups = new Map();
  for (const point of result.points) {
    if (!point.group_id || groups.has(point.group_id))
      throw new Error("坐标组标识重复或缺失");
    groups.set(point.group_id, { ...point, rows: [] });
  }
  const seen = new Set();
  const ordered = new Set();
  for (const device of result.checklist) {
    const group = groups.get(device.group_id);
    if (
      !group ||
      !device.device_id ||
      seen.has(device.device_id) ||
      device.x !== group.x ||
      device.y !== group.y
    )
      throw new Error("设备清单和地图坐标组不一致");
    seen.add(device.device_id);
    group.rows.push(device);
    ordered.add(group);
  }
  if (
    seen.size !== result.total ||
    ordered.size !== groups.size ||
    [...groups.values()].some((group) => group.rows.length !== group.devices)
  )
    throw new Error("设备清单不完整");
  return [...ordered].map((group, i) => ({
    ...group,
    label: "坐标组 " + (i + 1),
  }));
}

export function inspectionCsv({ center, groups, selectedDevice }) {
  const rows = [
    [
      "核查中心",
      selectedDevice?.device_id ?? "地图选点",
      "中心 X",
      center.x,
      "中心 Y",
      center.y,
      "半径（米）",
      center.radius,
      "坐标系",
      "EPSG:4547",
    ],
    ["分组说明", "按平面坐标分组；现场位置待核对"],
    [
      "坐标组",
      "组标识",
      "设备 X（米）",
      "设备 Y（米）",
      "设备编号",
      "关联模型",
      "监测指标",
      "安装高度（米）",
      "平面距离（米）",
      "核对结果",
      "备注",
    ],
    ...groups.flatMap((group) =>
      group.rows.map((device) => [
        group.label,
        group.group_id,
        device.x,
        device.y,
        device.device_id,
        device.model_name ?? "",
        device.indicators ?? "",
        device.height_m ?? "",
        device.distance_m.toFixed(3),
        "",
        "",
      ]),
    ),
  ];
  return (
    "\ufeff" +
    rows
      .map((row) =>
        row
          .map((value) => {
            const raw = String(value);
            const safe = /^[\s\uFEFF]*[=+@-]/.test(raw) ? "'" + raw : raw;
            return '"' + safe.replaceAll('"', '""') + '"';
          })
          .join(","),
      )
      .join("\r\n")
  );
}
