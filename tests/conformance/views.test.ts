import { readFile } from "node:fs/promises";
import { posix } from "node:path";
import { describe, expect, it } from "vitest";
import { parseView, projectView } from "../../packages/core/src/index.js";
import type { ViewProjectionOptions } from "../../packages/core/src/index.js";

const root = new URL("../../", import.meta.url);
const fixture = (file: string) => readFile(new URL(file, root), "utf8");
const examples = await fixture("docs/examples.md");
const viewExamples = new Map([...examples.matchAll(
  /^\x60([^\x60\r\n]+\.sysview)\x60[^\r\n]*\r?\n\r?\n\x60{3}sysview\r?\n([\s\S]*?)^\x60{3}/gm,
)].map(([, file, text]) => [file, text]));

function example(file: string) {
  const directory = file === "emergency.sysview" ? "examples/emergency/" : "examples/";
  const text = viewExamples.get(file);
  if (text === undefined) throw new Error("Missing example " + file);
  return { file: "/" + directory + file, text };
}

function project(text: string, model = "", options?: ViewProjectionOptions) {
  return projectView({ file: "/test.sysview", text }, () => ({ file: "/test.sysmodel", text: model }), options);
}

const loadFixture = async (from: string, path: string) => {
  const file = posix.resolve(posix.dirname(from), path);
  return { file, text: await fixture(file.slice(1)) };
};

describe("视图语法与诊断", () => {
  it("空视图可以投影，保留源文本和视图 ID", async () => {
    const source = { file: "/空图.sysview", text: "\uFEFF/** 留空 */ view 空图 {}" };
    const result = await projectView(source, () => { throw new Error("没有导入"); });
    expect(result.diagnostics).toEqual([]);
    expect(result.ast?.source).toBe(source);
    expect(result.ast?.view.doc?.text).toBe(" 留空 ");
    expect(result.graph).toEqual({
      identity: { file: source.file, id: "空图" },
      nodes: [], edges: [], loops: [], pipes: [], boundaries: [], scope: [],
    });
  });

  it.each([
    'import { x } from "./x.sysmodel"',
    "view one {} view two {}",
    'view one { from "./x.sysmodel" }',
    'view one { @color("#FFFFFF") scope x }',
    "view one { show x scope x }",
    "view one { show x as tree }",
    "view one { show outside }",
    "view one { @route(from.left, to.middle) show x }",
    "view one { @route(from.left, (0, 1),) show x }",
  ])("拒绝 %s 并报告源码范围", (text) => {
    const { ast, diagnostics } = parseView({ file: "/bad.sysview", text });
    expect(ast).toBeNull();
    expect(diagnostics).toEqual([expect.objectContaining({
      code: "E_SYNTAX", file: "/bad.sysview", range: expect.anything(),
    })]);
  });

  it.each([
    ["scope v", "E_REFERENCE_KIND"],
    ["scope e, e", "E_SCOPE_DUPLICATE"],
    ["show v as pipe", "E_SHOW_ROLE"],
    ["show s as stock show s as variable", "E_SHOW_DUPLICATE"],
    ["show f show f as pipe", "E_SHOW_DUPLICATE"],
    ["show f.loss", "E_REFERENCE"],
    ["@pos(0, 0) show f", "E_ANNOTATION_TARGET"],
    ["@route(from.right, to.left) show e", "E_ANNOTATION_TARGET"],
    ['@purpose("目标") show e', "E_ANNOTATION_TARGET"],
    ["@size(-0.0, 1) show e", "E_ANNOTATION_ARGS"],
    ['@color("#FFFFFF\\n") show e', "E_ANNOTATION_ARGS"],
    ["@pos(0, 0) @pos(1, 1) show e", "E_ANNOTATION_REPEAT"],
    ["@org.ref(missing) show e", "E_REFERENCE"],
  ])("报告 %s 的语义问题", async (body, code) => {
    const result = await project(
      'import { e, v, s, f } from "./test.sysmodel"\nview test { ' + body + " }",
      "element e var v stock s flow f outside -> s",
    );
    expect(result.graph).toBeNull();
    expect(result.diagnostics).toEqual([expect.objectContaining({ code, file: "/test.sysview" })]);
    if (code.endsWith("DUPLICATE")) expect(result.diagnostics[0].related).toHaveLength(1);
  });

  it("保留扩展、折点和链接，警告时仍生成图", async () => {
    const result = await project([
      'import { e, relLink, f as draw } from "./test.sysmodel"',
      '/** 可读 [[draw.loss]]，未知 [[missing]]。 */',
      '@frame(-10, 0, 50, 40) view test {',
      '  @icon("unregistered") @org.ref(draw.loss) @hint show e',
      '  @route(from.right, (-02.5, 3), (1, 0), to.left) @label("连接") show relLink',
      '}',
    ].join("\n"), "element e element b rel relLink e -> b stock s flow f s -> outside", {
      isKnownIcon: () => false,
    });
    expect(result.diagnostics.map(({ code }) => code)).toEqual(["W_DOC_LINK", "W_UNKNOWN_ICON", "W_UNKNOWN_ANNOTATION"]);
    expect(result.references.filter(({ target }) => "part" in target)).toMatchObject([
      { target: { id: "f", part: "loss" } },
      { target: { id: "f", part: "loss" } },
    ]);
    expect(result.graph?.nodes.find(({ identity }) => identity.id === "e")?.selection?.annotations.map(({ name }) => name))
      .toEqual(["icon", "org.ref", "hint"]);
    expect(result.graph?.edges[0]).toMatchObject({
      visibleFrom: { id: "e" }, visibleTo: { id: "b" },
      route: { from: "right", to: "left", points: [
        [{ value: "-02.5" }, { value: "3" }], [{ value: "1" }, { value: "0" }],
      ] },
    });
  });

  it("遵守模型导入规则，保留依赖中的错误位置", async () => {
    const source = { file: "/test.sysview", text: 'import { x } from "./broken.sysmodel" view test { show x }' };
    const result = await projectView(source, () => ({
      file: "/broken.sysmodel", text: 'import { x } from "./broken.sysmodel" element x',
    }));
    expect(result.graph).toBeNull();
    expect(result.diagnostics).toContainEqual(expect.objectContaining({ code: "E_IMPORT_CYCLE", file: "/broken.sysmodel" }));

    const invalid = await project('import { e } from "./other.sysview" view test {}', "element e");
    expect(invalid.diagnostics).toMatchObject([{ code: "E_IMPORT_PATH", file: "/test.sysview" }]);
    const duplicate = await project('import { e, e as copy } from "./test.sysmodel" view test {}', "element e");
    expect(duplicate.diagnostics).toMatchObject([{ code: "E_IMPORT_DUPLICATE" }]);
  });
});

describe("视图投影验收", () => {
  it("限水反馈图补出四个量、四条边和有序的 B 回路", async () => {
    const source = example("views/drought.sysview");
    const result = await projectView(source, loadFixture);
    expect(result.diagnostics).toEqual([]);
    const graph = result.graph!;
    expect(graph.scope.map(({ id }) => id)).toEqual(["reservoir", "pump", "dispatch"]);
    expect(graph.nodes.map(({ identity }) => identity.id).sort()).toEqual(["pumping", "raw", "restriction", "risk"]);
    expect(graph.nodes.find(({ identity }) => identity.id === "raw")).toMatchObject({
      role: "variable", selection: { doc: { text: " 原水不足时，先观察这一项。 " }, annotations: [{ name: "pos" }] },
    });
    expect(graph.pipes).toEqual([]);
    expect(graph.edges).toHaveLength(4);
    const loss = graph.edges.find(({ identity }) => "part" in identity);
    expect(loss).toMatchObject({
      identity: { id: "pumping", part: "loss" }, from: { id: "pumping" }, to: { id: "raw" },
      polarity: "-", introducedBy: [{ id: "regulation" }],
    });
    expect(graph.loops).toMatchObject([{
      identity: { id: "regulation" }, polarity: "B",
      members: [{ id: "warning" }, { id: "decision" }, { id: "limit" }, { id: "pumping", part: "loss" }],
    }]);

    const mix = await projectView({ ...source, text: source.text.replace(/}\s*$/, "show pumping as pipe\n}") }, loadFixture);
    expect(mix.diagnostics).toEqual([]);
    const rate = mix.graph?.nodes.find(({ identity }) => identity.id === "pumping");
    const pipe = mix.graph?.pipes[0];
    expect(rate?.role).toBe("variable");
    expect(pipe?.identity).toBe(rate?.identity);
    expect(pipe).toMatchObject({ from: { id: "raw" }, to: { id: "clean" } });
    expect(mix.graph?.nodes).toHaveLength(5);

    const unknown = await projectView(source, async (from, path) => {
      const model = await loadFixture(from, path);
      return { ...model, text: model.text.replace("risk -> restriction +", "risk -> restriction ?") };
    });
    expect(unknown.diagnostics).toEqual([]);
    expect(unknown.graph?.loops[0].polarity).toBe("?");
    expect(unknown.graph?.edges).toHaveLength(4);
  });

  it("全景和细节的折叠投影保留真实端点和手动路线", async () => {
    const overview = await projectView(example("views/overview.sysview"), loadFixture);
    expect(overview.diagnostics).toEqual([]);
    expect(overview.graph?.nodes.filter(({ hiddenBy }) => !hiddenBy)).toHaveLength(2);
    expect(overview.graph?.edges).toMatchObject([{
      identity: { id: "supply" }, from: { id: "pump" }, visibleFrom: { id: "reservoir" },
      to: { id: "plant" }, visibleTo: { id: "plant" },
    }]);

    const station = example("views/station.sysview");
    const expanded = await projectView(station, loadFixture);
    const collapsed = await projectView({ ...station, text: station.text.replace("@expanded", "") }, loadFixture);
    expect(expanded.diagnostics).toEqual([]);
    expect(collapsed.diagnostics).toEqual([]);
    expect(expanded.graph?.nodes.filter(({ hiddenBy }) => !hiddenBy)).toHaveLength(4);
    expect(expanded.graph?.nodes.find(({ identity }) => identity.id === "pump")?.container?.id).toBe("reservoir");
    expect(collapsed.graph?.nodes.find(({ identity }) => identity.id === "pump")).toMatchObject({
      hiddenBy: { id: "reservoir" }, selection: { annotations: [{ name: "pos" }] },
    });
    const openSupply = expanded.graph?.edges.find(({ identity }) => identity.id === "supply");
    const closedSupply = collapsed.graph?.edges.find(({ identity }) => identity.id === "supply");
    expect(openSupply?.route?.points).toHaveLength(2);
    expect(openSupply?.visibleFrom.id).toBe("pump");
    expect(closedSupply).toMatchObject({
      identity: openSupply?.identity, from: openSupply?.from, visibleFrom: { id: "reservoir" },
      route: undefined,
      selection: { annotations: [{
        from: "right", to: "left", points: [[{ value: "480" }, { value: "140" }], [{ value: "480" }, { value: "260" }]],
      }] },
    });
    expect(collapsed.graph?.edges.find(({ identity }) => identity.id === "control")?.visibleTo.id).toBe("reservoir");
  });

  it("折叠隐藏内部连线，同时保留可见节点原有的自连", async () => {
    const result = await project(
      'import { root, leaf, inner, self } from "./test.sysmodel" view test { show root @expanded show leaf show inner show self }',
      "element root { element middle { element leaf { element child } } } rel inner leaf -> root rel self root -> root",
    );
    expect(result.diagnostics).toEqual([]);
    expect(result.graph?.nodes).toMatchObject([
      { identity: { id: "root" } },
      { identity: { id: "leaf" }, expanded: true, hiddenBy: { id: "root" } },
      { identity: { id: "child" }, hiddenBy: { id: "root" } },
    ]);
    expect(result.graph?.edges).toMatchObject([
      { identity: { id: "inner" }, hidden: true, visibleFrom: { id: "root" }, visibleTo: { id: "root" } },
      { identity: { id: "self" }, hidden: false },
    ]);
  });

  it("共享的边保留全部回路归属", async () => {
    const result = await project(
      'import { l1, l2 } from "./test.sysmodel" view test { show l1 show l2 }',
      "var a var b cause ab a -> b + cause ba b -> a - loop l1 { ab ba } loop l2 { ba ab }",
    );
    expect(result.diagnostics).toEqual([]);
    expect(result.graph?.edges).toHaveLength(2);
    expect(result.graph?.edges[0].introducedBy).toMatchObject([{ id: "l1" }, { id: "l2" }]);
    expect(result.graph?.loops.map(({ members }) => members.map(({ id }) => id))).toEqual([["ab", "ba"], ["ba", "ab"]]);
  });

  it("直接选择流量别名的派生边只补出速率和对应存量", async () => {
    const result = await project(
      'import { f as draw } from "./test.sysmodel" view test { show draw.loss as edge }',
      "stock raw stock clean flow f raw -> clean",
    );
    expect(result.diagnostics).toEqual([]);
    expect(result.graph?.nodes).toMatchObject([
      { identity: { id: "f" }, role: "variable" },
      { identity: { id: "raw" }, role: "stock" },
    ]);
    expect(result.graph?.edges).toMatchObject([{ identity: { id: "f", part: "loss" }, polarity: "-" }]);
    expect(result.graph?.pipes).toEqual([]);
  });

  it("每个边界只属于对应管道的一端", async () => {
    const result = await projectView(example("views/stocks.sysview"), loadFixture);
    expect(result.diagnostics).toEqual([]);
    expect(result.graph?.nodes).toHaveLength(2);
    expect(result.graph?.edges).toEqual([]);
    expect(result.graph?.pipes).toHaveLength(3);
    expect(result.graph?.boundaries).toMatchObject([
      { flow: { id: "intake" }, end: "from" },
      { flow: { id: "consumption" }, end: "to" },
    ]);
    expect(result.graph?.pipes[0].from).toBe(result.graph?.boundaries[0]);
    expect(result.graph?.pipes[2].to).toBe(result.graph?.boundaries[1]);
  });

  it("跨区同名对象按定义文件区分，改别名保留北库位置", async () => {
    const source = example("emergency.sysview");
    const original = await projectView(source, loadFixture);
    const renamed = await projectView({ ...source, text: source.text.replaceAll("source", "northHere") }, loadFixture);
    for (const result of [original, renamed]) {
      expect(result.diagnostics).toEqual([]);
      expect(result.graph?.nodes).toMatchObject([
        { identity: { file: "/examples/emergency/north.sysmodel", id: "reservoir" },
          selection: { annotations: [{ name: "pos", args: [{ value: { value: "160" } }, { value: { value: "120" } }] }] } },
        { identity: { file: "/examples/emergency/south.sysmodel", id: "reservoir" } },
      ]);
      expect(result.graph?.edges).toHaveLength(1);
      expect(result.graph?.edges[0].from).toBe(result.graph?.nodes[0].identity);
      expect(result.graph?.edges[0].to).toBe(result.graph?.nodes[1].identity);
    }
  });

  it.each([
    ["system_atlas.sysview", 11, 14],
    ["docs/design/writeback.sysview", 9, 10],
    ["docs/design/maintenance.sysview", 5, 7],
  ])("核对项目自己的 %s", async (file, nodes, edges) => {
    const result = await projectView({ file: "/" + file, text: await fixture(file) }, loadFixture);
    expect(result.diagnostics).toEqual([]);
    expect(result.graph?.nodes.filter(({ hiddenBy }) => !hiddenBy)).toHaveLength(nodes);
    expect(result.graph?.edges.filter(({ hidden }) => !hidden)).toHaveLength(edges);
    if (file !== "docs/design/maintenance.sysview") {
      expect(result.graph?.edges.find(({ identity }) => identity.id === "submitSources")).toMatchObject({
        to: { id: "resolver" }, visibleTo: { id: file === "system_atlas.sysview" ? "core" : "resolver" },
      });
    }
  });
});
