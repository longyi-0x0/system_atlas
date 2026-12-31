import { SourceLocations, SyntaxIssue } from "./diagnostics.js";
import { readDocumentation } from "./documentation.js";
import { tokenize } from "./lexer.js";
import type { Token } from "./lexer.js";
import type {
  Annotation, AnnotationValue, Argument, Declaration, Documentation, Endpoint, Expression,
  ImportDeclaration, ModelAst, Name, NumberLiteral, ParseResult, Polarity,
  QuantityDeclaration, Reference, SourceFile, Span,
} from "./types.js";
import type { RouteAnnotation, RouteSide, ViewAst, ViewParseResult, ViewRole, ViewSelection } from "./view-types.js";

const quantityKinds = ["var", "param", "input", "stock"] as const;
const declarationKinds = ["element", "rel", ...quantityKinds, "flow", "cause", "loop"] as const;
type DeclarationKind = typeof declarationKinds[number];
const viewRoles = ["node", "variable", "stock", "pipe", "edge", "loop"] as const;
const routeSides = ["top", "right", "bottom", "left"] as const;

class Parser {
  private readonly tokens: Generator<Token, void>;
  private readonly lookahead: Token[] = [];
  private lastEnd = 0;

  constructor(private readonly source: SourceFile) {
    this.tokens = tokenize(source.text);
  }

  model(): ModelAst {
    const imports = this.imports();
    const declarations: Declaration[] = [];
    while (this.peek().kind !== "eof") declarations.push(this.declaration(false));
    return { source: this.source, imports, declarations };
  }

  view(): ViewAst {
    const imports = this.imports();
    const { start } = this.peek();
    const prefix = this.prefix();
    this.expect("view");
    const name = this.name();
    const label = this.label();
    this.expect("{");
    let scope: Name[] | undefined;
    if (this.accept("scope")) {
      scope = [this.name()];
      while (this.accept(",")) scope.push(this.name());
    }
    const selections: ViewSelection[] = [];
    while (!this.at("}")) selections.push(this.selection());
    const { end } = this.expect("}");
    if (this.peek().kind !== "eof") this.fail("文件结束");
    return {
      source: this.source,
      imports,
      view: { ...prefix, id: name.id, nameSpan: name.span, label, scope, selections, span: { start, end } },
    };
  }

  private selection(): ViewSelection {
    const { start } = this.peek();
    const doc = this.doc();
    const annotations: (Annotation | RouteAnnotation)[] = [];
    while (this.at("@")) annotations.push(this.annotation(true));
    this.expect("show");
    const target = this.ref();
    let role: ViewRole | undefined;
    if (this.accept("as")) {
      role = viewRoles.find((value) => this.at(value));
      if (!role) this.fail("图形形式 " + viewRoles.join("、"));
      this.take();
    }
    return { target, role, doc, annotations, span: { start, end: this.lastEnd } };
  }

  private peek(ahead = 0): Token {
    while (this.lookahead.length <= ahead) {
      const result = this.tokens.next();
      if (result.done) {
        return { kind: "eof", value: "", start: this.source.text.length, end: this.source.text.length };
      }
      this.lookahead.push(result.value);
    }
    return this.lookahead[ahead];
  }

  private take(): Token {
    const token = this.peek();
    this.lookahead.shift();
    this.lastEnd = token.end;
    return token;
  }

  private at(value: string, ahead = 0): boolean {
    const token = this.peek(ahead);
    return (token.kind === "symbol" || token.kind === "keyword" || token.kind === "id") &&
      token.value === value;
  }

  private accept(value: string): boolean {
    if (!this.at(value)) return false;
    this.take();
    return true;
  }

  private fail(expected: string): never {
    const token = this.peek();
    const actual = token.kind === "eof" ? "文件结束" : JSON.stringify(this.source.text.slice(token.start, token.end));
    throw new SyntaxIssue("E_SYNTAX", token, "期望" + expected + "，遇到 " + actual);
  }

  private expect(value: string): Token {
    if (!this.at(value)) this.fail(" " + JSON.stringify(value));
    return this.take();
  }

  private expectKind(kind: "id" | "number" | "string", expected: string): Token {
    if (this.peek().kind !== kind) this.fail(expected);
    return this.take();
  }

  private name(): Name {
    const token = this.expectKind("id", "标识符");
    return { id: token.value, span: { start: token.start, end: token.end } };
  }

  private ref(): Reference {
    const name = this.name();
    if (!this.accept(".")) return name;
    if (!this.at("loss") && !this.at("gain")) this.fail("派生引用 loss 或 gain");
    const part = this.take();
    return { id: name.id, part: part.value as Reference["part"], span: { start: name.span.start, end: part.end } };
  }

  private imports(): ImportDeclaration[] {
    const imports: ImportDeclaration[] = [];
    while (this.at("import")) imports.push(this.importDeclaration());
    return imports;
  }

  private importDeclaration(): ImportDeclaration {
    this.expect("import");
    this.expect("{");
    const bindings: { imported: Name; local: Name }[] = [];
    do {
      const imported = this.name();
      const local = this.accept("as") ? this.name() : imported;
      bindings.push({ imported, local });
    } while (this.accept(","));
    this.expect("}");
    this.expect("from");
    const path = this.expectKind("string", "导入路径字符串");
    return { path: path.value, pathSpan: { start: path.start, end: path.end }, bindings };
  }

  private doc(): Documentation | undefined {
    if (this.peek().kind !== "doc") return;
    const token = this.take();
    return readDocumentation(token.value, { start: token.start, end: token.end });
  }

  private prefix(): { doc?: Documentation; annotations: Annotation[] } {
    const doc = this.doc();
    const annotations: Annotation[] = [];
    while (this.at("@")) annotations.push(this.annotation());
    return { doc, annotations };
  }

  private annotation(): Annotation;
  private annotation(allowRoute: true): Annotation | RouteAnnotation;
  private annotation(allowRoute = false): Annotation | RouteAnnotation {
    const { start } = this.expect("@");
    let name = this.name().id;
    while (this.accept(".")) name += "." + this.name().id;
    if (name === "route") {
      if (allowRoute) return this.route(start);
      throw new SyntaxIssue("E_ANNOTATION_TARGET", { start, end: this.lastEnd }, "@route 只适用于视图中的线");
    }
    const args: Argument[] = [];
    if (this.accept("(")) {
      const named = this.peek().kind === "id" && this.at("=", 1);
      const keys = new Set<string>();
      do {
        const name = named ? this.name() : undefined;
        if (name) {
          this.expect("=");
          if (keys.has(name.id)) {
            throw new SyntaxIssue("E_ANNOTATION_ARGS", name.span, "重复的注解参数 " + name.id);
          }
          keys.add(name.id);
        }
        args.push({ name, value: this.annotationValue() });
      } while (this.accept(","));
      this.expect(")");
    }
    return { name, args, span: { start, end: this.lastEnd } };
  }

  private route(start: number): RouteAnnotation {
    this.expect("(");
    this.expect("from");
    const from = this.side();
    this.expect(",");
    const points: [NumberLiteral, NumberLiteral][] = [];
    while (this.accept("(")) {
      const x = this.number(true);
      this.expect(",");
      const y = this.number(true);
      this.expect(")");
      this.expect(",");
      points.push([x, y]);
    }
    this.expect("to");
    const to = this.side();
    const { end } = this.expect(")");
    return { name: "route", from, points, to, span: { start, end } };
  }

  private side(): RouteSide {
    this.expect(".");
    const side = routeSides.find((value) => this.at(value));
    if (!side) this.fail("端口所在边 " + routeSides.join("、"));
    this.take();
    return side;
  }

  private annotationValue(): AnnotationValue {
    const token = this.peek();
    if (token.kind === "string") {
      this.take();
      return { kind: "string", value: token.value, span: { start: token.start, end: token.end } };
    }
    if (token.kind === "number" || this.at("-")) return this.number(true);
    if (this.at("true") || this.at("false")) {
      this.take();
      return { kind: "boolean", value: token.value === "true", span: { start: token.start, end: token.end } };
    }
    return { kind: "reference", ...this.ref() };
  }

  private number(signed: boolean): NumberLiteral {
    const { start } = this.peek();
    const minus = signed && this.accept("-");
    const digit = this.expectKind("number", "十进制数");
    return { kind: "number", value: (minus ? "-" : "") + digit.value, span: { start, end: digit.end } };
  }

  private label(): string | undefined {
    if (this.peek().kind !== "string") return;
    const token = this.take();
    if (token.value.trim() === "") {
      throw new SyntaxIssue("E_LABEL", token, "显示名必须包含非空白字符");
    }
    return token.value;
  }

  private endpoint(): Endpoint {
    if (!this.at("outside")) return this.name();
    const { start, end } = this.take();
    return { outside: true, span: { start, end } };
  }

  private declaration(onlyQuantity: true): QuantityDeclaration;
  private declaration(onlyQuantity: false): Declaration;
  private declaration(onlyQuantity: boolean): Declaration {
    const { start } = this.peek();
    const prefix = this.prefix();
    const kinds = onlyQuantity ? quantityKinds : declarationKinds;
    if (!kinds.some((kind) => this.at(kind))) {
      this.fail(onlyQuantity ? "关系内的量声明（var、param、input 或 stock）" : "模型声明");
    }
    const kind = this.take().value as DeclarationKind;
    const name = this.name();
    const base = (label: string | undefined) => ({
      ...prefix, id: name.id, nameSpan: name.span, label, span: { start, end: this.lastEnd },
    });

    switch (kind) {
      case "element": {
        const label = this.label();
        const children: Declaration[] = [];
        if (this.accept("{")) {
          while (!this.accept("}")) children.push(this.declaration(false));
        }
        return { ...base(label), kind, children };
      }
      case "rel": {
        const from = this.name();
        this.expect("->");
        const to = this.name();
        const label = this.label();
        const children: QuantityDeclaration[] = [];
        if (this.accept("{")) {
          while (!this.accept("}")) children.push(this.declaration(true));
        }
        return { ...base(label), kind, from, to, children };
      }
      case "var": {
        const label = this.label();
        const formula = this.accept("=") ? this.expression() : undefined;
        return { ...base(label), kind, formula };
      }
      case "param":
      case "input": {
        const label = this.label();
        const value = this.accept("=") ? this.number(true) : undefined;
        return { ...base(label), kind, value };
      }
      case "stock": {
        const label = this.label();
        return { ...base(label), kind };
      }
      case "flow": {
        const from = this.endpoint();
        this.expect("->");
        const to = this.endpoint();
        const label = this.label();
        const formula = this.accept("=") ? this.expression() : undefined;
        return { ...base(label), kind, from, to, formula };
      }
      case "cause": {
        const from = this.name();
        this.expect("->");
        const to = this.name();
        if (!this.at("+") && !this.at("-") && !this.at("?")) this.fail("极性 +、- 或 ?");
        const polarity = this.take().value as Polarity;
        const label = this.label();
        return { ...base(label), kind, from, to, polarity };
      }
      case "loop": {
        const label = this.label();
        this.expect("{");
        const members = [this.ref()];
        while (!this.accept("}")) members.push(this.ref());
        return { ...base(label), kind, members };
      }
    }
  }

  private expression(minPrecedence = 1): Expression {
    let left = this.primary();
    while (true) {
      const operator = (["+", "-", "*", "/"] as const).find((candidate) => this.at(candidate));
      if (!operator) break;
      const precedence = operator === "+" || operator === "-" ? 1 : 2;
      if (precedence < minPrecedence) break;
      this.take();
      const right = this.expression(precedence + 1);
      left = { kind: "binary", operator, left, right, span: { start: left.span.start, end: right.span.end } };
    }
    return left;
  }

  private primary(): Expression {
    const { start } = this.peek();
    if (this.accept("-")) {
      const value = this.primary();
      return { kind: "unary", value, span: { start, end: value.span.end } };
    }
    if (this.accept("(")) {
      const value = this.expression();
      const { end } = this.expect(")");
      return { kind: "group", value, span: { start, end } };
    }
    if (this.peek().kind === "number") return this.number(false);
    const name = this.name();
    if ((name.id === "min" || name.id === "max") && this.accept("(")) {
      const left = this.expression();
      this.expect(",");
      const right = this.expression();
      const { end } = this.expect(")");
      return { kind: "call", operator: name.id, left, right, span: { start, end } };
    }
    return { kind: "reference", ...name };
  }
}

function parse<Ast>(source: SourceFile, read: (parser: Parser) => Ast) {
  try {
    return { ast: read(new Parser(source)), diagnostics: [] };
  } catch (error) {
    if (!(error instanceof SyntaxIssue)) throw error;
    return { ast: null, diagnostics: [new SourceLocations(source).diagnostic(error.code, error.span, error.message)] };
  }
}

export function parseModel(source: SourceFile): ParseResult {
  return parse(source, (parser) => parser.model());
}

export function parseView(source: SourceFile): ViewParseResult {
  return parse(source, (parser) => parser.view());
}
