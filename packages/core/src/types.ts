export interface SourceFile {
  readonly file: string;
  readonly text: string;
}

/** UTF-16 source offsets. The end offset is exclusive. */
export interface Span {
  readonly start: number;
  readonly end: number;
}

export interface Position {
  readonly offset: number;
  readonly line: number;
  readonly column: number;
}

export interface SourceRange {
  readonly start: Position;
  readonly end: Position;
}

export interface RelatedLocation {
  readonly file: string;
  readonly range: SourceRange;
  readonly message: string;
}

export interface Diagnostic {
  readonly code: string;
  readonly severity: "error" | "warning";
  readonly message: string;
  readonly file?: string;
  readonly range?: SourceRange;
  readonly related?: readonly RelatedLocation[];
}

export type FlowPart = "loss" | "gain";
export type Polarity = "+" | "-" | "?";
export type LoopPolarity = "R" | "B" | "?";

export interface Name {
  readonly id: string;
  readonly span: Span;
}

export interface Reference extends Name {
  readonly part?: FlowPart;
}

export interface NumberLiteral {
  readonly kind: "number";
  /** Decimal spelling with the optional sign. */
  readonly value: string;
  readonly span: Span;
}

export type Expression =
  | NumberLiteral
  | ({ readonly kind: "reference" } & Name)
  | { readonly kind: "unary"; readonly value: Expression; readonly span: Span }
  | {
      readonly kind: "binary" | "call";
      readonly operator: "+" | "-" | "*" | "/" | "min" | "max";
      readonly left: Expression;
      readonly right: Expression;
      readonly span: Span;
    }
  | { readonly kind: "group"; readonly value: Expression; readonly span: Span };

export type AnnotationValue =
  | NumberLiteral
  | { readonly kind: "string"; readonly value: string; readonly span: Span }
  | { readonly kind: "boolean"; readonly value: boolean; readonly span: Span }
  | ({ readonly kind: "reference" } & Reference);

export interface Argument {
  readonly name?: Name;
  readonly value: AnnotationValue;
}

export interface Annotation {
  readonly name: string;
  readonly args: readonly Argument[];
  readonly span: Span;
}

export interface Documentation {
  readonly text: string;
  readonly span: Span;
}

interface DeclarationBase extends Name {
  readonly nameSpan: Span;
  readonly label?: string;
  readonly doc?: Documentation;
  readonly annotations: readonly Annotation[];
}

export type Endpoint = Name | { readonly outside: true; readonly span: Span };

export type QuantityDeclaration = DeclarationBase & (
  | { readonly kind: "var"; readonly formula?: Expression }
  | { readonly kind: "param" | "input"; readonly value?: NumberLiteral }
  | { readonly kind: "stock" }
);

export type Declaration = QuantityDeclaration | (DeclarationBase & (
  | { readonly kind: "element"; readonly children: readonly Declaration[] }
  | { readonly kind: "rel"; readonly from: Name; readonly to: Name; readonly children: readonly QuantityDeclaration[] }
  | { readonly kind: "flow"; readonly from: Endpoint; readonly to: Endpoint; readonly formula?: Expression }
  | { readonly kind: "cause"; readonly from: Name; readonly to: Name; readonly polarity: Polarity }
  | { readonly kind: "loop"; readonly members: readonly Reference[] }
));

export interface ImportDeclaration {
  readonly path: string;
  readonly pathSpan: Span;
  readonly bindings: readonly { readonly imported: Name; readonly local: Name }[];
}

export interface ModelAst {
  readonly source: SourceFile;
  readonly imports: readonly ImportDeclaration[];
  readonly declarations: readonly Declaration[];
}

export interface ParseResult {
  readonly ast: ModelAst | null;
  readonly diagnostics: readonly Diagnostic[];
}

export interface ObjectIdentity {
  readonly file: string;
  readonly id: string;
}

export interface DerivedIdentity extends ObjectIdentity {
  readonly part: FlowPart;
}

export interface ModelObject {
  readonly identity: ObjectIdentity;
  readonly parent?: ObjectIdentity;
  readonly declaration: Declaration;
}

export interface BoundReference {
  readonly span: Span;
  readonly target: ObjectIdentity | DerivedIdentity;
}

export interface ImportDependency {
  readonly pathSpan: Span;
  readonly file: string;
}

export interface AnalyzedFile {
  readonly source: SourceFile;
  readonly ast: ModelAst | null;
  readonly dependencies: readonly ImportDependency[];
  readonly objects: ReadonlyMap<string, ModelObject>;
  readonly references: readonly BoundReference[];
}

export interface DerivedEdge {
  readonly identity: DerivedIdentity;
  readonly from: ObjectIdentity;
  readonly to: ObjectIdentity;
  readonly polarity: "+" | "-";
}

export interface AnalyzedLoop {
  readonly identity: ObjectIdentity;
  readonly members: readonly (ObjectIdentity | DerivedIdentity)[];
  readonly polarity: LoopPolarity;
}

export interface AnalysisResult {
  readonly entry: string;
  readonly files: ReadonlyMap<string, AnalyzedFile>;
  readonly derivedEdges: readonly DerivedEdge[];
  readonly loops: readonly AnalyzedLoop[];
  readonly diagnostics: readonly Diagnostic[];
}

/** Resolve relative to the importing file. Return a canonical identity or throw on failure. */
export type LoadImport = (fromFile: string, path: string) => SourceFile | Promise<SourceFile>;
