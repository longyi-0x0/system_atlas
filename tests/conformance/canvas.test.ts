import { readFile } from "node:fs/promises";
import { posix } from "node:path";
import { describe, expect, it } from "vitest";
import { layoutView } from "../../packages/canvas/src/layout.js";
import { projectView } from "../../packages/core/src/index.js";

const root = new URL("../../", import.meta.url);
const read = (file: string) => readFile(new URL(file.slice(1), root), "utf8");

async function preview(name: string, change?: (text: string) => string) {
  const file = "/examples/views/" + name + ".sysview";
  const text = await read(file);
  const projection = await projectView({ file, text: change ? change(text) : text }, async (from, path) => {
    const file = posix.resolve(posix.dirname(from), path);
    return { file, text: await read(file) };
  });
  expect(projection.diagnostics).toEqual([]);
  return { projection, layout: layoutView(projection)! };
}

describe("只读画板验收", () => {
  it("限水反馈图固定原水节点，自动布置其余节点并标出 B", async () => {
    const { projection, layout } = await preview("drought");
    expect(layout.title).toBe("枯水期调度");
    expect(layout.nodes).toHaveLength(4);
    expect(layout.lines).toHaveLength(4);
    expect(layout.loops).toMatchObject([{ label: "限水调节", model: { polarity: "B" } }]);
    const centers = layout.nodes.map(({ model, bounds }) => ({
      id: model.identity.id, x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2,
    }));
    expect(centers.find(({ id }) => id === "raw")).toEqual({ id: "raw", x: 180, y: 120 });
    expect(new Set(centers.map(({ x, y }) => x + "," + y)).size).toBe(4);
    expect(layoutView(projection)).toEqual(layout);
    expect(projection.graph?.nodes.filter(({ selection }) =>
      selection?.annotations.some(({ name }) => name === "pos"))).toHaveLength(1);
  });

  it("供水全景采用明确取景，折叠泵站后在水库边缘出线", async () => {
    const { layout } = await preview("overview");
    expect(layout.frame).toEqual({ x: 0, y: 0, width: 960, height: 480 });
    expect(layout.nodes.map(({ model }) => model.identity.id)).toEqual(["reservoir", "plant"]);
    expect(layout.lines).toMatchObject([{
      model: { from: { id: "pump" }, visibleFrom: { id: "reservoir" } },
      points: [{ x: 300, y: 240 }, { x: layout.nodes[1].bounds.x, y: 240 }],
    }]);
  });

  it("展开边框容纳泵站，手动折点随图形端点恢复", async () => {
    const { layout } = await preview("station");
    const pump = layout.nodes.find(({ model }) => model.identity.id === "pump")!.bounds;
    const reservoir = layout.nodes.find(({ model }) => model.identity.id === "reservoir")!.bounds;
    expect(reservoir.x).toBeLessThan(pump.x);
    expect(reservoir.y).toBeLessThan(pump.y);
    expect(reservoir.x + reservoir.width).toBeGreaterThan(pump.x + pump.width);
    expect(reservoir.y + reservoir.height).toBeGreaterThan(pump.y + pump.height);
    const supply = layout.lines.find(({ model }) => model.identity.id === "supply")!;
    expect(supply.points.slice(1, -1)).toEqual([{ x: 480, y: 140 }, { x: 480, y: 260 }]);
    const control = layout.lines.find(({ model }) => model.identity.id === "control")!;
    expect(control.points.at(-1)).toEqual({ x: 280, y: pump.y });
    const { layout: collapsed } = await preview("station", (text) => text.replace("@expanded", ""));
    expect(collapsed.lines.find(({ model }) => model.identity.id === "supply")?.points).toHaveLength(2);
  });

  it("存量图为两条管道的外端分别生成边界", async () => {
    const { layout } = await preview("stocks");
    expect(layout.nodes.map(({ model }) => model.role)).toEqual(["stock", "stock"]);
    expect(layout.boundaries).toHaveLength(2);
    expect(layout.lines.map(({ model }) => model.identity.id)).toEqual(["intake", "pumping", "consumption"]);
    expect(layout.boundaries[0].x).toBeLessThan(layout.nodes[0].bounds.x);
    expect(layout.boundaries[1].x).toBeGreaterThan(layout.nodes[1].bounds.x);
  });
});
