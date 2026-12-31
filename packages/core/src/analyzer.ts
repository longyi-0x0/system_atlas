import { checkAnnotations, quantities } from "./annotations.js";
import { SourceLocations } from "./diagnostics.js";
import { documentationLinks } from "./documentation.js";
import { parseModel } from "./parser.js";
import type {
  AnalysisResult, AnalyzedFile, AnalyzedLoop, BoundReference, Declaration, DerivedEdge, Diagnostic,
  Endpoint, Expression, FlowPart, ImportDeclaration, ImportDependency, LoadImport, ModelObject,
  Name, ObjectIdentity, Polarity, Reference, RelatedLocation, SourceFile, Span,
} from "./types.js";

type Kind = Declaration["kind"];
type Resolved = ModelObject | DerivedEdge;

interface Influence {
  readonly identity: BoundReference["target"];
  readonly from: ObjectIdentity;
  readonly to: ObjectIdentity;
  readonly polarity: Polarity;
}

interface FormulaDependency {
  readonly target: ModelObject;
  readonly span: Span;
}

interface ModelFile extends AnalyzedFile {
  readonly locations: SourceLocations;
  readonly objects: Map<string, ModelObject>;
  readonly names: Map<string, ModelObject>;
  readonly imports: Map<ImportDeclaration, ModelFile>;
  readonly dependencies: ImportDependency[];
  readonly references: BoundReference[];
}

function isRelativeModelPath(path: string): boolean {
  return path.endsWith(".sysmodel") && !path.includes("\\") && !path.includes("\0") &&
    !/^(?:\/|[a-z]:|[a-z][a-z0-9+.-]*:\/\/)/i.test(path);
}

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

class Analyzer {
  private readonly files = new Map<string, ModelFile>();
  private readonly diagnostics: Diagnostic[] = [];
  private readonly derived = new Map<ModelObject, Map<FlowPart, DerivedEdge>>();
  private readonly causes = new Map<ModelObject, Influence>();
  private readonly formulas = new Map<ModelObject, FormulaDependency[]>();
  private readonly loops: AnalyzedLoop[] = [];

  constructor(private readonly loadImport: LoadImport) {}

  async analyze(entry: SourceFile): Promise<AnalysisResult> {
    await this.load(entry, [], new Set());
    for (const file of this.files.values()) this.bindImports(file);
    for (const file of this.files.values()) {
      for (const object of file.objects.values()) this.checkFlow(file, object);
    }
    for (const file of this.files.values()) {
      for (const object of file.objects.values()) this.checkDeclaration(file, object);
    }
    for (const file of this.files.values()) {
      for (const object of file.objects.values()) this.checkLoop(file, object);
    }
    this.checkFormulaCycles();
    this.diagnostics.sort((a, b) =>
      compareText(a.file ?? "", b.file ?? "") ||
      (a.range?.start.offset ?? 0) - (b.range?.start.offset ?? 0) ||
      compareText(a.code, b.code));
    return {
      entry: entry.file,
      files: this.files,
      derivedEdges: [...this.derived.values()].flatMap((parts) => [...parts.values()]),
      loops: this.loops,
      diagnostics: this.diagnostics,
    };
  }

  private report(file: ModelFile, code: string, span: Span, message: string,
                 severity: Diagnostic["severity"] = "error", related?: readonly RelatedLocation[]) {
    this.diagnostics.push(file.locations.diagnostic(code, span, message, severity, related));
  }

  private async load(source: SourceFile, stack: string[], active: Set<string>): Promise<ModelFile> {
    const cached = this.files.get(source.file);
    if (cached) return cached;

    const parsed = parseModel(source);
    this.diagnostics.push(...parsed.diagnostics);
    const file: ModelFile = {
      source, ast: parsed.ast, locations: new SourceLocations(source),
      objects: new Map(), names: new Map(), imports: new Map(), dependencies: [], references: [],
    };
    this.files.set(source.file, file);
    if (!parsed.ast) return file;

    this.collect(file, parsed.ast.declarations);
    stack.push(source.file);
    active.add(source.file);
    for (const declaration of parsed.ast.imports) {
      if (!isRelativeModelPath(declaration.path)) {
        this.report(file, "E_IMPORT_PATH", declaration.pathSpan, "导入路径必须使用 / 并指向相对的 .sysmodel 文件");
        continue;
      }
      let target: SourceFile;
      try {
        target = await this.loadImport(source.file, declaration.path);
      } catch {
        this.report(file, "E_IMPORT_READ", declaration.pathSpan,
          "无法读取导入的 UTF-8 模型文件 " + JSON.stringify(declaration.path));
        continue;
      }
      file.dependencies.push({ pathSpan: declaration.pathSpan, file: target.file });
      if (active.has(target.file)) {
        const path = [...stack.slice(stack.indexOf(target.file)), target.file];
        this.report(file, "E_IMPORT_CYCLE", declaration.pathSpan, "循环导入：" + path.join(" → "));
        continue;
      }
      file.imports.set(declaration, await this.load(target, stack, active));
    }
    active.delete(source.file);
    stack.pop();
    return file;
  }

  private collect(file: ModelFile, declarations: readonly Declaration[], parent?: ObjectIdentity) {
    for (const declaration of declarations) {
      const { id } = declaration;
      const identity = { file: file.source.file, id };
      const previous = file.objects.get(id);
      if (previous) {
        this.report(file, "E_DUPLICATE_ID", declaration.nameSpan, "重复声明 " + id, "error",
          [file.locations.related(previous.declaration.nameSpan, "第一次声明 " + id)]);
      } else {
        const object = { identity, parent, declaration };
        file.objects.set(id, object);
        file.names.set(id, object);
      }
      if (declaration.kind === "element" || declaration.kind === "rel") {
        this.collect(file, declaration.children, identity);
      }
    }
  }

  private bindImports(file: ModelFile) {
    const localSpans = new Map<string, Span>();
    const importedObjects = new Map<ModelObject, Span>();
    for (const [id, object] of file.objects) localSpans.set(id, object.declaration.nameSpan);

    for (const declaration of file.ast?.imports ?? []) {
      const target = file.imports.get(declaration);
      for (const { imported, local } of declaration.bindings) {
        const previousName = localSpans.get(local.id);
        if (previousName) {
          this.report(file, "E_IMPORT_NAME", local.span, "导入名 " + local.id + " 与本地名称冲突", "error",
            [file.locations.related(previousName, "同名声明或导入")]);
          continue;
        }
        localSpans.set(local.id, local.span);
        if (!target?.ast) continue;
        const object = target.objects.get(imported.id);
        if (!object) {
          this.report(file, "E_IMPORT_TARGET", imported.span,
            target.source.file + " 未显式声明 " + imported.id);
          continue;
        }
        const previousObject = importedObjects.get(object);
        if (previousObject) {
          this.report(file, "E_IMPORT_DUPLICATE", imported.span, "同一对象不能直接导入两次：" + imported.id, "error",
            [file.locations.related(previousObject, "第一次导入 " + imported.id)]);
        } else {
          importedObjects.set(object, imported.span);
        }
        file.names.set(local.id, object);
        file.references.push({ span: imported.span, target: object.identity });
      }
    }
  }

  private resolve(file: ModelFile, ref: Reference, docLink?: string): Resolved | undefined {
    const object = file.names.get(ref.id);
    const resolved = ref.part ? object && this.derived.get(object)?.get(ref.part) : object;
    if (resolved) {
      file.references.push({ span: ref.span, target: resolved.identity });
      return resolved;
    }
    if (docLink !== undefined) {
      this.report(file, "W_DOC_LINK", ref.span, "无法解析文档链接 " + docLink, "warning");
    } else {
      const printed = ref.id + (ref.part ? "." + ref.part : "");
      this.report(file, "E_REFERENCE", ref.span, "无法解析引用 " + printed);
    }
  }

  private objectOfKind(file: ModelFile, name: Reference, allowed: readonly Kind[]): ModelObject | undefined {
    const resolved = this.resolve(file, name);
    if (!resolved) return;
    if ("declaration" in resolved && allowed.includes(resolved.declaration.kind)) return resolved;
    const actual = "declaration" in resolved ? resolved.declaration.kind : "派生边";
    this.report(file, "E_REFERENCE_KIND", name.span, name.id + " 期望 " + allowed.join(" 或 ") + "，实际为 " + actual);
  }

  private stockEndpoint(file: ModelFile, endpoint: Endpoint): ModelObject | null | undefined {
    return "outside" in endpoint ? null : this.objectOfKind(file, endpoint, ["stock"]);
  }

  private checkFlow(file: ModelFile, object: ModelObject) {
    const { declaration, identity } = object;
    if (declaration.kind !== "flow") return;
    const from = this.stockEndpoint(file, declaration.from);
    const to = this.stockEndpoint(file, declaration.to);
    if (from === undefined || to === undefined) return;
    if (from === to) {
      this.report(file, "E_FLOW_ENDPOINTS", declaration.to.span, from === null
        ? "流量 " + identity.id + " 至少需要一个存量端点"
        : "流量 " + identity.id + " 的两端必须是不同的存量");
      return;
    }
    const edges = new Map<FlowPart, DerivedEdge>();
    if (from) edges.set("loss", { identity: { ...identity, part: "loss" }, from: identity, to: from.identity, polarity: "-" });
    if (to) edges.set("gain", { identity: { ...identity, part: "gain" }, from: identity, to: to.identity, polarity: "+" });
    this.derived.set(object, edges);
  }

  private checkDeclaration(file: ModelFile, object: ModelObject) {
    const { declaration, identity } = object;
    checkAnnotations(declaration, (code, span, message, severity) => this.report(file, code, span, message, severity));
    for (const annotation of declaration.annotations) {
      for (const arg of annotation.args) {
        if (arg.value.kind !== "reference") continue;
        if (annotation.name === "via") this.objectOfKind(file, arg.value, ["rel"]);
        else this.resolve(file, arg.value);
      }
    }
    if (declaration.doc) {
      for (const { span, raw, reference } of documentationLinks(file.source.text, declaration.doc)) {
        if (reference) this.resolve(file, reference, raw);
        else this.report(file, "W_DOC_LINK", span, "无效的文档链接 " + raw, "warning");
      }
    }
    if (declaration.kind === "rel") {
      this.objectOfKind(file, declaration.from, ["element"]);
      this.objectOfKind(file, declaration.to, ["element"]);
    }
    if (declaration.kind === "cause") {
      const from = this.objectOfKind(file, declaration.from, quantities);
      const to = this.objectOfKind(file, declaration.to, ["var", "flow"]);
      if (from && to) this.causes.set(object, { identity, from: from.identity, to: to.identity, polarity: declaration.polarity });
    }
    if ((declaration.kind === "var" || declaration.kind === "flow") && declaration.formula) {
      this.formulas.set(object, this.formulaReferences(file, declaration.formula));
    }
  }

  private formulaReferences(file: ModelFile, expression: Expression): FormulaDependency[] {
    const pending = [expression];
    const dependencies: FormulaDependency[] = [];
    while (pending.length > 0) {
      const node = pending.pop()!;
      switch (node.kind) {
        case "reference": {
          const target = this.objectOfKind(file, node, quantities);
          if (target) dependencies.push({ target, span: node.span });
          break;
        }
        case "binary":
        case "call":
          pending.push(node.right, node.left);
          break;
        case "unary":
        case "group":
          pending.push(node.value);
          break;
      }
    }
    return dependencies;
  }

  private checkFormulaCycles() {
    const visited = new Set<ModelObject>();
    for (const origin of this.formulas.keys()) {
      if (visited.has(origin)) continue;
      const stack = [{ object: origin, index: 0 }];
      const active = new Map([[origin, 0]]);
      visited.add(origin);

      while (stack.length > 0) {
        const frame = stack[stack.length - 1];
        const edge = this.formulas.get(frame.object)?.[frame.index++];
        if (!edge) {
          active.delete(frame.object);
          stack.pop();
          continue;
        }
        const position = active.get(edge.target);
        if (position !== undefined) {
          const path = [...stack.slice(position).map((item) => item.object), edge.target];
          this.report(this.files.get(frame.object.identity.file)!, "E_FORMULA_CYCLE", edge.span,
            "公式存在代数环：" + path.map((item) => item.identity.id).join(" → "));
        } else if (this.formulas.has(edge.target) && !visited.has(edge.target)) {
          visited.add(edge.target);
          active.set(edge.target, stack.length);
          stack.push({ object: edge.target, index: 0 });
        }
      }
    }
  }

  private checkLoop(file: ModelFile, object: ModelObject) {
    const { declaration, identity } = object;
    if (declaration.kind !== "loop") return;
    const members = declaration.members.map((reference) => {
      const resolved = this.resolve(file, reference);
      if (!resolved || !("declaration" in resolved)) return resolved;
      if (resolved.declaration.kind === "cause") return this.causes.get(resolved);
      this.report(file, "E_LOOP_MEMBER", reference.span, reference.id + " 期望因果边或流量派生边");
    });
    if (!members.every((edge): edge is Influence => edge !== undefined)) return;

    const seen = new Map<ObjectIdentity, Span>();
    let negative = 0;
    let unknown = false;
    let valid = true;
    for (const [index, current] of members.entries()) {
      const nextIndex = (index + 1) % members.length;
      const next = members[nextIndex];
      const currentSpan = declaration.members[index].span;
      const previous = seen.get(current.from);
      if (current.to !== next.from) {
        this.report(file, "E_LOOP_OPEN", declaration.members[nextIndex].span,
          "回路 " + identity.id + " 不闭合：" + current.to.id + " 与 " + next.from.id + " 不是同一个量", "error",
          [file.locations.related(currentSpan, "上一条边在此处结束")]);
        valid = false;
      }
      if (previous) {
        this.report(file, "E_LOOP_REPEAT", currentSpan,
          "回路 " + identity.id + " 重复经过量 " + current.from.id, "error",
          [file.locations.related(previous, "第一次经过该量")]);
        valid = false;
      } else {
        seen.set(current.from, currentSpan);
      }
      if (current.polarity === "-") negative++;
      if (current.polarity === "?") unknown = true;
    }
    if (valid) this.loops.push({
      identity, members: members.map((edge) => edge.identity),
      polarity: unknown ? "?" : negative % 2 === 0 ? "R" : "B",
    });
  }
}

export function analyzeModel(entry: SourceFile, loadImport: LoadImport): Promise<AnalysisResult> {
  return new Analyzer(loadImport).analyze(entry);
}
