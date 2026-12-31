import type {
  AnalysisResult, BoundReference, Declaration, Name, ObjectIdentity,
} from "./types.js";
import type {
  ProjectedBoundary, ProjectedEdge, ProjectedLoop, ProjectedNode, ProjectedPipe,
  ViewAst, ViewGraph, ViewRole, ViewSelection,
} from "./view-types.js";

type Identity = BoundReference["target"];
type ModelResults = Pick<AnalysisResult, "files" | "derivedEdges" | "loops">;
export type ViewSlot = "node" | "edge" | "pipe" | "loop";

export interface BoundSelection {
  readonly role: ViewRole;
  readonly selection: ViewSelection;
}

const roles: Record<Declaration["kind"] | "derived", readonly ViewRole[]> = {
  element: ["node"],
  var: ["variable"],
  param: ["variable"],
  input: ["variable"],
  stock: ["stock", "variable"],
  flow: ["pipe", "variable"],
  rel: ["edge"],
  cause: ["edge"],
  derived: ["edge"],
  loop: ["loop"],
};

export function viewRolesFor(kind: keyof typeof roles): readonly ViewRole[] {
  return roles[kind];
}

export function viewSlot(role: ViewRole): ViewSlot {
  return role === "stock" || role === "variable" ? "node" : role;
}

type Selected = ReadonlyMap<Identity, ReadonlyMap<ViewSlot, BoundSelection>>;
type WithSources<T> = Omit<T, "introducedBy"> & { introducedBy: Identity[] };
type EdgeDraft = WithSources<Omit<ProjectedEdge, "hidden" | "visibleFrom" | "visibleTo">>;
type Placement = Pick<ProjectedNode, "hiddenBy" | "container">;

function routeFor(selection: ViewSelection | undefined) {
  return selection?.annotations.find((annotation) => "from" in annotation);
}

function addSource(sources: Identity[], source?: Identity) {
  if (source && !sources.includes(source)) sources.push(source);
}

export function buildViewGraph(
  ast: ViewAst, scope: ReadonlySet<ObjectIdentity> | undefined, selections: Selected, models: ModelResults,
): ViewGraph {
  const builder = new GraphBuilder(models, selections);
  return builder.build(ast, scope);
}

/** Receives bound selections and models that have passed validation. */
class GraphBuilder {
  private readonly nodes = new Map<Identity, WithSources<ProjectedNode>>();
  private readonly edges = new Map<Identity, EdgeDraft>();
  private readonly pipes: ProjectedPipe[] = [];
  private readonly boundaries: ProjectedBoundary[] = [];
  private readonly loops: ProjectedLoop[] = [];
  private readonly references = new Map<string, Map<number, Identity>>();
  private readonly derived;
  private readonly modelLoops;

  constructor(private readonly models: ModelResults, private readonly selections: Selected) {
    this.derived = new Map(models.derivedEdges.map((edge) => [edge.identity, edge]));
    this.modelLoops = new Map(models.loops.map((loop) => [loop.identity, loop]));
  }

  build(ast: ViewAst, scope: ReadonlySet<ObjectIdentity> | undefined): ViewGraph {
    for (const [identity, bySlot] of this.selections) {
      for (const [slot, { selection }] of bySlot) {
        switch (slot) {
          case "node": {
            const node = this.addNode(identity);
            const { declaration } = this.object(identity);
            if (node.expanded && declaration.kind === "element") {
              for (const child of declaration.children) {
                if (child.kind === "element") {
                  this.addNode(this.models.files.get(identity.file)!.objects.get(child.id)!.identity, identity);
                }
              }
            }
            break;
          }
          case "edge": this.addEdge(identity); break;
          case "pipe": this.addPipe(identity, selection); break;
          case "loop": this.addLoop(identity, selection); break;
        }
      }
    }

    const { inScope, placements } = this.placeElements(scope);
    return {
      identity: { file: ast.source.file, id: ast.view.id },
      scope: [...inScope],
      nodes: [...this.nodes.values()].map((node) => ({ ...node, ...placements.get(node.identity) })),
      edges: [...this.edges.values()].map((edge) => this.placeEdge(edge, placements)),
      pipes: this.pipes,
      boundaries: this.boundaries,
      loops: this.loops,
    };
  }

  private object(identity: ObjectIdentity) {
    return this.models.files.get(identity.file)!.objects.get(identity.id)!;
  }

  private endpoint(file: string, name: Name) {
    let byOffset = this.references.get(file);
    if (!byOffset) {
      byOffset = new Map(this.models.files.get(file)!.references.map(({ span, target }) => [span.start, target]));
      this.references.set(file, byOffset);
    }
    return byOffset.get(name.span.start)!;
  }

  private addNode(identity: ObjectIdentity, source?: Identity) {
    let node = this.nodes.get(identity);
    if (!node) {
      const bound = this.selections.get(identity)?.get("node");
      const selection = bound?.selection;
      const { kind } = this.object(identity).declaration;
      const role = kind === "element" ? "node" : kind === "stock" && bound?.role !== "variable" ? "stock" : "variable";
      node = {
        identity, role, selection, introducedBy: [],
        expanded: selection?.annotations.some(({ name }) => name === "expanded") ?? false,
      };
      this.nodes.set(identity, node);
    }
    addSource(node.introducedBy, source);
    return node;
  }

  private addEdge(identity: Identity, source?: Identity) {
    let edge = this.edges.get(identity);
    if (!edge) {
      const selection = this.selections.get(identity)?.get("edge")?.selection;
      const endpoints = this.edgeEndpoints(identity);
      edge = { identity, selection, ...endpoints, route: routeFor(selection), introducedBy: [] };
      this.edges.set(identity, edge);
      this.addNode(edge.from, identity);
      this.addNode(edge.to, identity);
    }
    addSource(edge.introducedBy, source);
  }

  private edgeEndpoints(identity: Identity) {
    if ("part" in identity) {
      const { from, to, polarity } = this.derived.get(identity)!;
      return { from, to, polarity };
    }
    const { declaration } = this.object(identity);
    if (declaration.kind !== "rel" && declaration.kind !== "cause") throw new Error("Expected edge");
    return {
      from: this.endpoint(identity.file, declaration.from),
      to: this.endpoint(identity.file, declaration.to),
      polarity: declaration.kind === "cause" ? declaration.polarity : undefined,
    };
  }

  private addPipe(identity: ObjectIdentity, selection: ViewSelection) {
    const { declaration } = this.object(identity);
    if (declaration.kind !== "flow") throw new Error("Expected flow");
    const endpoints = (end: "from" | "to") => {
      const endpoint = declaration[end];
      if ("outside" in endpoint) {
        const boundary: ProjectedBoundary = { flow: identity, end };
        this.boundaries.push(boundary);
        return boundary;
      }
      const stock = this.endpoint(identity.file, endpoint);
      this.addNode(stock, identity);
      return stock;
    };
    this.pipes.push({
      identity, selection, introducedBy: [], from: endpoints("from"), to: endpoints("to"), route: routeFor(selection),
    });
  }

  private addLoop(identity: ObjectIdentity, selection: ViewSelection) {
    const loop = this.modelLoops.get(identity)!;
    this.loops.push({ ...loop, selection, introducedBy: [] });
    for (const member of loop.members) this.addEdge(member, identity);
  }

  private placeElements(scope: ReadonlySet<ObjectIdentity> | undefined) {
    const inScope = new Set<ObjectIdentity>();
    const placements = new Map<ObjectIdentity, Placement>();
    const descendantPlacements = new Map<ObjectIdentity, Placement>();
    for (const file of this.models.files.values()) {
      // Model declarations are collected in containment order, parents before children.
      for (const { identity, declaration, parent } of file.objects.values()) {
        if (declaration.kind !== "element") continue;
        if (!scope || scope.has(identity) || (parent && inScope.has(parent))) inScope.add(identity);

        const inherited = parent && descendantPlacements.get(parent);
        const node = this.nodes.get(identity);
        if (node && inherited) placements.set(identity, inherited);
        const childPlacement = node && !inherited?.hiddenBy
          ? node.expanded ? { container: identity } : { hiddenBy: identity }
          : inherited;
        if (childPlacement) descendantPlacements.set(identity, childPlacement);
      }
    }
    return { inScope, placements };
  }

  private placeEdge(edge: EdgeDraft, placements: ReadonlyMap<ObjectIdentity, Placement>): ProjectedEdge {
    const visibleFrom = placements.get(edge.from)?.hiddenBy ?? edge.from;
    const visibleTo = placements.get(edge.to)?.hiddenBy ?? edge.to;
    const projected = visibleFrom !== edge.from || visibleTo !== edge.to;
    return {
      ...edge, visibleFrom, visibleTo,
      hidden: projected && visibleFrom === visibleTo,
      route: projected ? undefined : edge.route,
    };
  }
}
