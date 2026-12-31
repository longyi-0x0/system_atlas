import type {
  Annotation, AnalyzedFile, BoundReference, Diagnostic, Documentation, ImportDeclaration, ImportDependency,
  LoopPolarity, Name, NumberLiteral, ObjectIdentity, Polarity, Reference, SourceFile, Span,
} from "./types.js";

export type ViewRole = "node" | "variable" | "stock" | "pipe" | "edge" | "loop";
export type RouteSide = "top" | "right" | "bottom" | "left";

export interface RouteAnnotation {
  readonly name: "route";
  readonly from: RouteSide;
  readonly points: readonly (readonly [NumberLiteral, NumberLiteral])[];
  readonly to: RouteSide;
  readonly span: Span;
}

export interface ViewSelection {
  readonly target: Reference;
  readonly role?: ViewRole;
  readonly doc?: Documentation;
  readonly annotations: readonly (Annotation | RouteAnnotation)[];
  readonly span: Span;
}

export interface ViewAst {
  readonly source: SourceFile;
  readonly imports: readonly ImportDeclaration[];
  readonly view: Name & {
    readonly nameSpan: Span;
    readonly label?: string;
    readonly doc?: Documentation;
    readonly annotations: readonly Annotation[];
    readonly scope?: readonly Name[];
    readonly selections: readonly ViewSelection[];
  };
}

export interface ViewParseResult {
  readonly ast: ViewAst | null;
  readonly diagnostics: readonly Diagnostic[];
}

export interface ViewProjectionOptions {
  readonly isKnownIcon?: (name: string) => boolean;
}

interface ProjectedObject {
  readonly identity: BoundReference["target"];
  readonly selection?: ViewSelection;
  /** Model objects whose presence required this item in the graph. */
  readonly introducedBy: readonly BoundReference["target"][];
}

export interface ProjectedNode extends ProjectedObject {
  readonly role: "node" | "variable" | "stock";
  readonly hiddenBy?: ObjectIdentity;
  readonly container?: ObjectIdentity;
  readonly expanded: boolean;
}

export interface ProjectedEdge extends ProjectedObject {
  readonly from: ObjectIdentity;
  readonly to: ObjectIdentity;
  readonly visibleFrom: ObjectIdentity;
  readonly visibleTo: ObjectIdentity;
  readonly hidden: boolean;
  readonly polarity?: Polarity;
  readonly route?: RouteAnnotation;
}

export interface ProjectedBoundary {
  readonly flow: ObjectIdentity;
  readonly end: "from" | "to";
}

export interface ProjectedPipe extends ProjectedObject {
  readonly from: ObjectIdentity | ProjectedBoundary;
  readonly to: ObjectIdentity | ProjectedBoundary;
  readonly route?: RouteAnnotation;
}

export interface ProjectedLoop extends ProjectedObject {
  readonly members: readonly BoundReference["target"][];
  readonly polarity: LoopPolarity;
}

export interface ViewGraph {
  readonly identity: ObjectIdentity;
  readonly scope: readonly ObjectIdentity[];
  readonly nodes: readonly ProjectedNode[];
  readonly edges: readonly ProjectedEdge[];
  readonly pipes: readonly ProjectedPipe[];
  readonly boundaries: readonly ProjectedBoundary[];
  readonly loops: readonly ProjectedLoop[];
}

export interface ViewProjectionResult {
  readonly ast: ViewAst | null;
  readonly files: ReadonlyMap<string, AnalyzedFile>;
  readonly dependencies: readonly ImportDependency[];
  readonly references: readonly BoundReference[];
  readonly graph: ViewGraph | null;
  readonly diagnostics: readonly Diagnostic[];
}
