import { readFile } from "node:fs/promises";
import { posix } from "node:path";
import { describe, expect, it } from "vitest";
import { analyzeModel, parseModel } from "../../packages/core/src/index.js";
import type { AnalysisResult } from "../../packages/core/src/index.js";

function analyze(text: string, imports: Record<string, string> = {}) {
  return analyzeModel({ file: "/main.sysmodel", text }, (from, path) => {
    const file = posix.resolve(posix.dirname(from), path);
    if (!Object.hasOwn(imports, file)) throw new Error("missing fixture: " + file);
    return { file, text: imports[file] };
  });
}

const fixture = (file: string) => readFile(new URL("../../examples/" + file, import.meta.url), "utf8");
const codes = (result: AnalysisResult) => result.diagnostics.map((diagnostic) => diagnostic.code);

describe("词法与模型产生式", () => {
  it("保留原文、Unicode ID、文档和带类型的注解参数", () => {
    const text = [
      "\uFEFF/**", " * 第一段", " *", " * - 列表", " */",
      '/* 普通注释 */ @purpose("供水") @purpose("防洪")',
      '  @org.detail(说明 = "一行\\n二行", weight = -001.25, ok = true, asset = 水库)',
      'element 水库 "库" { /**/ element 𐐀 } // 行末',
    ].join("\r\n");
    const source = { file: "/main.sysmodel", text };
    const { ast, diagnostics } = parseModel(source);
    expect(diagnostics).toEqual([]);
    expect(ast?.source).toBe(source);
    expect(ast?.declarations[0]).toMatchObject({
      kind: "element", id: "水库", label: "库", doc: { text: "第一段\n\n- 列表" },
      children: [{ kind: "element", id: "𐐀", doc: { text: "" } }],
      annotations: [
        { name: "purpose", args: [{ value: { kind: "string", value: "供水" } }] },
        { name: "purpose", args: [{ value: { kind: "string", value: "防洪" } }] },
        { name: "org.detail", args: [
          { name: { id: "说明" }, value: { kind: "string", value: "一行\n二行" } },
          { name: { id: "weight" }, value: { kind: "number", value: "-001.25" } },
          { name: { id: "ok" }, value: { kind: "boolean", value: true } },
          { name: { id: "asset" }, value: { kind: "reference", id: "水库" } },
        ] },
      ],
    });
  });

  it("公式按优先级和左结合解析，min 与 max 也可以作 ID", () => {
    const result = parseModel({ file: "/a.sysmodel", text: "input min = -2 var r = -min * 2 / 3 + max(0, (min - 4)) - 1" });
    expect(result.diagnostics).toEqual([]);
    expect(result.ast?.declarations[1]).toMatchObject({ formula: {
      kind: "binary", operator: "-",
      left: {
        operator: "+",
        left: { operator: "/", left: { operator: "*", left: { kind: "unary" } } },
        right: { kind: "call", operator: "max", right: { kind: "group", value: { operator: "-" } } },
      },
      right: { kind: "number", value: "1" },
    } });
  });

  it.each([
    ["element view", "E_SYNTAX"],
    ["element x;", "E_TOKEN"],
    ['element x "\\q"', "E_STRING"],
    ['element x "换\n行"', "E_STRING"],
    ['element x "x', "E_STRING"],
    ["/*", "E_COMMENT"],
    ['element x "  "', "E_LABEL"],
    ["element x { /**/ }", "E_SYNTAX"],
    ["/**a*/ /**b*/ element x", "E_SYNTAX"],
    ["@external /**a*/ element x", "E_SYNTAX"],
    ["@external() element x", "E_SYNTAX"],
    ['@type("x",) element x', "E_SYNTAX"],
    ['@org.m(a = "x", "y") element x', "E_SYNTAX"],
    ["@org.m(a = 1, a = 2) element x", "E_ANNOTATION_ARGS"],
    ['import { x, } from "./x.sysmodel"', "E_SYNTAX"],
    ['import { f.loss } from "./x.sysmodel"', "E_SYNTAX"],
    ['/**x*/ import { x } from "./x.sysmodel"', "E_SYNTAX"],
    ['element y import { x } from "./x.sysmodel"', "E_SYNTAX"],
    ["view first {}", "E_SYNTAX"],
    ["rel r a -> b { flow f a -> b }", "E_SYNTAX"],
    ["stock s = 1", "E_SYNTAX"],
    ["param p = 1 + 2", "E_SYNTAX"],
    ["param p = .5", "E_SYNTAX"],
    ["var v = x.loss", "E_SYNTAX"],
    ["var v = sum(1, 2)", "E_SYNTAX"],
    ["loop l {}", "E_SYNTAX"],
  ])("拒绝 %s", (text, code) => {
    const result = parseModel({ file: "/a.sysmodel", text });
    expect(result.ast).toBeNull();
    expect(result.diagnostics).toEqual([expect.objectContaining({ code, severity: "error", range: expect.anything() })]);
  });
});

describe("纸面用例与对象身份", () => {
  it.each([
    ["water.sysmodel", "regulation", "B"],
    ["inventory.sysmodel", "inventoryBalance", "B"],
    ["team.sysmodel", "learning", "R"],
  ])("校验 %s 并推导反馈", async (file, id, polarity) => {
    const result = await analyze(await fixture(file));
    expect(result.diagnostics).toEqual([]);
    expect(result.loops).toMatchObject([{ identity: { file: "/main.sysmodel", id }, polarity }]);
  });

  it("校验项目自身的设计模型", async () => {
    const file = new URL("../../docs/design/system_atlas.sysmodel", import.meta.url);
    const result = await analyze(await readFile(file, "utf8"));
    expect(result.diagnostics).toEqual([]);
    expect(result.files.get("/main.sysmodel")?.objects.get("resolver")?.parent?.id).toBe("core");
  });

  it("跨模型关系的两个同名 ID 分别绑定到定义文件", async () => {
    const result = await analyze(await fixture("emergency/emergency.sysmodel"), {
      "/north.sysmodel": await fixture("emergency/north.sysmodel"),
      "/south.sysmodel": await fixture("emergency/south.sysmodel"),
    });
    expect(result.diagnostics).toEqual([]);
    const refs = result.files.get("/main.sysmodel")?.references;
    expect(refs?.slice(-2).map(({ target }) => target)).toEqual([
      { file: "/north.sysmodel", id: "reservoir" }, { file: "/south.sysmodel", id: "reservoir" },
    ]);
  });

  it("绑定前向引用和关系内的量，合并重复加载的共享文件", async () => {
    const result = await analyze([
      'import { reading as upstream, link } from "./branch.sysmodel"',
      'import { ext } from "./base.sysmodel"',
      "rel local a -> a element a var sample = upstream",
    ].join("\n"), {
      "/branch.sysmodel": 'import { ext } from "./nested/../base.sysmodel" rel link station -> ext { var reading } element station',
      "/base.sysmodel": "@unrecognized element ext",
    });
    expect(codes(result)).toEqual(["W_UNKNOWN_ANNOTATION"]);
    expect(result.files.size).toBe(3);
    expect(result.files.get("/branch.sysmodel")?.objects.get("reading")?.parent).toEqual({
      file: "/branch.sysmodel", id: "link",
    });
    expect(result.files.get("/main.sysmodel")?.references.at(-1)?.target).toEqual({
      file: "/branch.sysmodel", id: "reading",
    });
  });

  it("NFC 同名声明跨种类、层级报错，并同时定位两处", async () => {
    const result = await analyze("element e\u0301 {\r\n    var é\r\n}");
    expect(result.diagnostics).toMatchObject([{
      code: "E_DUPLICATE_ID", range: { start: { line: 2, column: 9 } },
      related: [{ range: { start: { line: 1, column: 9 } } }],
    }]);
  });

  it("循环导入报告环中路径，独立依赖依旧校验", async () => {
    const result = await analyze([
      'import { next } from "./b.sysmodel"',
      'import { other } from "./c.sysmodel"',
      "element root",
    ].join("\n"), {
      "/b.sysmodel": 'import { root } from "./nested/../main.sysmodel" element next',
      "/c.sysmodel": "element other @initial(1) element bad",
      "/main.sysmodel": "",
    });
    expect(codes(result)).toEqual(["E_IMPORT_CYCLE", "E_ANNOTATION_TARGET"]);
    expect(result.diagnostics[0].message).toContain("/main.sysmodel → /b.sysmodel → /main.sysmodel");
  });

  it.each([
    ['import { x as z, y as z } from "./sub.sysmodel"', "E_IMPORT_NAME"],
    ['import { x as z } from "./sub.sysmodel" element z', "E_IMPORT_NAME"],
    ['import { x as z, x as w } from "./sub.sysmodel"', "E_IMPORT_DUPLICATE"],
    ['import { imported } from "./sub.sysmodel"', "E_IMPORT_TARGET"],
    ['import { x as z } from "./sub.sysmodel" rel e x -> z', "E_REFERENCE"],
    ['import { x } from "/sub.sysmodel"', "E_IMPORT_PATH"],
    ['import { x } from "https://example.com/sub.sysmodel"', "E_IMPORT_PATH"],
    ['import { x } from "./sub.sysview"', "E_IMPORT_PATH"],
    ['import { x } from "./missing.sysmodel"', "E_IMPORT_READ"],
  ])("诊断 %s", async (text, expected) => {
    expect(codes(await analyze(text, {
      "/sub.sysmodel": 'import { x as imported } from "./leaf.sysmodel" element x element y',
      "/leaf.sysmodel": "element x",
    }))).toEqual([expected]);
  });
});

describe("注解、公式与回路", () => {
  it.each([
    ['@type("a") @type("b") element x', "E_ANNOTATION_REPEAT"],
    ['@purpose("供水", "防洪") element x', "E_ANNOTATION_ARGS"],
    ["@tag(1) element x", "E_ANNOTATION_ARGS"],
    ["@external(true) element x", "E_ANNOTATION_ARGS"],
    ["@pos(0, 0) element x", "E_ANNOTATION_TARGET"],
    ["@route(from.right, to.left) element x", "E_ANNOTATION_TARGET"],
    ["@range(min = 2, max = 1) stock x", "E_RANGE_ORDER"],
    ["element x var y = x", "E_REFERENCE_KIND"],
    ["element x stock s rel r x -> s", "E_REFERENCE_KIND"],
    ["element x stock s flow f x -> s", "E_REFERENCE_KIND"],
    ["stock s flow f s -> s", "E_FLOW_ENDPOINTS"],
    ["flow f outside -> outside", "E_FLOW_ENDPOINTS"],
    ["stock x var y cause c y -> x +", "E_REFERENCE_KIND"],
    ["param x var y cause c y -> x +", "E_REFERENCE_KIND"],
    ["var v loop l { v }", "E_LOOP_MEMBER"],
    ["@org.owner(missing) element x", "E_REFERENCE"],
    ["stock s flow f outside -> s @org.edge(f.loss) element x", "E_REFERENCE"],
  ])("诊断 %s", async (text, expected) => {
    expect(codes(await analyze(text))).toEqual([expected]);
  });

  it("用精确十进制比较范围并保留越界初值", async () => {
    const result = await analyze(
      "@initial(9007199254740993) @range(max = 9007199254740992, min = -0.0) stock s\n" +
      "@range(min = -1.230, max = -1.23) param boundary = -1.2300",
    );
    expect(codes(result)).toEqual(["W_RANGE"]);
    expect(result.diagnostics[0].severity).toBe("warning");
    expect(result.files.get("/main.sysmodel")?.objects.get("s")?.declaration.annotations[0].args[0].value)
      .toMatchObject({ value: "9007199254740993" });
  });

  it("文档跳过代码中的引用，警告定位到原始文档文本", async () => {
    const ticks = String.fromCharCode(96).repeat(2);
    const text = [
      "/**", " * 链接 [[present]]，引用 [[missing]]。", " * 行内 " + ticks + "[[code]]" + ticks,
      " * ~~~sysmodel", " * [[fenced]]", " * ~~~", " */", "element present",
    ].join("\r\n");
    const result = await analyze(text);
    expect(codes(result)).toEqual(["W_DOC_LINK"]);
    const range = result.diagnostics[0].range!;
    expect(range.start.line).toBe(2);
    expect(text.slice(range.start.offset, range.end.offset)).toBe("[[missing]]");
    expect(result.files.get("/main.sysmodel")?.references).toMatchObject([{ target: { id: "present" } }]);
  });

  it("按共用词法解析跨行文档引用，并保留引用的源码跨度", async () => {
    const text = [
      "/**", " * [[f", " *   . loss ]] 与 [[other]]", " */",
      "stock origin flow f origin -> outside element other",
    ].join("\r\n");
    const result = await analyze(text);
    expect(result.diagnostics).toEqual([]);
    const links = result.files.get("/main.sysmodel")?.references.filter(({ span }) => span.start < text.indexOf("*/"));
    expect(links?.map(({ span, target }) => [text.slice(span.start, span.end), target])).toEqual([
      ["[[f\r\n *   . loss ]]", { file: "/main.sysmodel", id: "f", part: "loss" }],
      ["[[other]]", { file: "/main.sysmodel", id: "other" }],
    ]);
  });

  it("更改因果边极性为未知时保留回路顺序和延迟", async () => {
    const water = (await fixture("water.sysmodel")).replace("decision risk -> restriction +", "decision risk -> restriction ?");
    const result = await analyze(water);
    expect(result.diagnostics).toEqual([]);
    expect(result.loops[0]).toMatchObject({
      polarity: "?", members: [{ id: "warning" }, { id: "decision" }, { id: "limit" }, { id: "pumping", part: "loss" }],
    });
    expect(result.files.get("/main.sysmodel")?.objects.get("decision")?.declaration.annotations[0].name).toBe("delay");
  });

  it("流量必须经由关系，断环定位相邻的边", async () => {
    const water = (await fixture("water.sysmodel")).replace("@via(supply)", "@via(plant)").replace("pumping.loss", "pumping.gain");
    const result = await analyze(water);
    expect(codes(result).sort()).toEqual(["E_LOOP_OPEN", "E_REFERENCE_KIND"]);
    const open = result.diagnostics.find((diagnostic) => diagnostic.code === "E_LOOP_OPEN")!;
    expect(open.related?.[0].range.start.line).toBeGreaterThan(open.range!.start.line);
    expect(result.loops).toEqual([]);
  });

  it("回路允许一次自影响，拒绝重复经过的量", async () => {
    const result = await analyze("var x cause c x -> x - loop once { c } loop twice { c c }");
    expect(result.loops).toMatchObject([{ identity: { id: "once" }, polarity: "B" }]);
    expect(codes(result)).toEqual(["E_LOOP_REPEAT"]);
  });

  it("跨文件引用派生边与流量共享定义身份", async () => {
    const result = await analyze('import { f as draw } from "./s.sysmodel" @org.edge(draw.loss) element x', {
      "/s.sysmodel": "stock s flow f s -> outside",
    });
    expect(result.diagnostics).toEqual([]);
    expect(result.derivedEdges).toEqual([{
      identity: { file: "/s.sysmodel", id: "f", part: "loss" },
      from: { file: "/s.sysmodel", id: "f" }, to: { file: "/s.sysmodel", id: "s" }, polarity: "-",
    }]);
    expect(result.files.get("/main.sysmodel")?.references.at(-1)?.target).toEqual(result.derivedEdges[0].identity);
  });

  it("侦测公式直接或间接代数环，存量打断公式依赖", async () => {
    const result = await analyze(
      "var x = y var y = x var self = self stock onHand var gap = onHand flow receipt outside -> onHand = gap",
    );
    expect(codes(result)).toEqual(["E_FORMULA_CYCLE", "E_FORMULA_CYCLE"]);
    expect(result.diagnostics.map((diagnostic) => diagnostic.message)).toEqual([
      "公式存在代数环：x → y → x", "公式存在代数环：self → self",
    ]);
  });
});
