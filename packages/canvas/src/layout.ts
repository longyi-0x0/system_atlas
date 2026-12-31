import type {
  Annotation, ObjectIdentity, ProjectedEdge, ProjectedLoop, ProjectedNode, ProjectedPipe,
  RouteAnnotation, RouteSide, ViewProjectionResult, ViewSelection,
} from "@system-atlas/core";

export interface Point { readonly x: number; readonly y: number }
export interface Rectangle extends Point { readonly width: number; readonly height: number }

export interface CanvasNode {
  readonly model: ProjectedNode;
  readonly label: string;
  readonly color?: string;
  readonly bounds: Rectangle;
}

export interface CanvasLine {
  readonly model: ProjectedEdge | ProjectedPipe;
  readonly label: string;
  readonly color?: string;
  readonly points: readonly Point[];
}

export interface CanvasLoop {
  readonly model: ProjectedLoop;
  readonly label: string;
  readonly color?: string;
  readonly bounds: Rectangle;
}

export interface CanvasLayout {
  readonly title: string;
  readonly question?: string;
  readonly frame: Rectangle;
  readonly nodes: readonly CanvasNode[];
  readonly lines: readonly CanvasLine[];
  readonly boundaries: readonly Rectangle[];
  readonly loops: readonly CanvasLoop[];
}

const identityKey = (identity: ObjectIdentity & { readonly part?: string }) =>
  JSON.stringify([identity.file, identity.id, identity.part]);

function numeric(value: string) {
  const number = Number(value);
  if (!Number.isFinite(number) || Math.abs(number) > Number.MAX_SAFE_INTEGER || (number === 0 && /[1-9]/.test(value))) {
    throw new RangeError("画布坐标或尺寸超出可绘制范围");
  }
  return number;
}

function numbers(annotations: readonly (Annotation | RouteAnnotation)[] | undefined, name: string) {
  const annotation = annotations?.find((item): item is Annotation => item.name === name && "args" in item);
  return annotation?.args.map(({ value }) => {
    if (value.kind !== "number") throw new TypeError("预期画布注解使用数值");
    return numeric(value.value);
  });
}

function string(annotations: ViewSelection["annotations"] | undefined, name: string) {
  const annotation = annotations?.find((item): item is Annotation => item.name === name && "args" in item);
  const value = annotation?.args[0]?.value;
  return value?.kind === "string" ? value.value : undefined;
}

const center = (rect: Rectangle): Point => ({ x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 });
const box = (point: Point, width: number, height: number): Rectangle =>
  ({ x: point.x - width / 2, y: point.y - height / 2, width, height });
const translate = (rect: Rectangle, delta: Point): Rectangle =>
  ({ ...rect, x: rect.x + delta.x, y: rect.y + delta.y });
const grow = (rect: Rectangle, inset: number): Rectangle =>
  ({ x: rect.x - inset, y: rect.y - inset, width: rect.width + inset * 2, height: rect.height + inset * 2 });

function extent(rectangles: readonly Rectangle[]): Rectangle | undefined {
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for (const rect of rectangles) {
    left = Math.min(left, rect.x);
    top = Math.min(top, rect.y);
    right = Math.max(right, rect.x + rect.width);
    bottom = Math.max(bottom, rect.y + rect.height);
  }
  if (rectangles.length) return { x: left, y: top, width: right - left, height: bottom - top };
}

function overlaps(a: Rectangle, b: Rectangle) {
  return a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
}

interface NodePlacement {
  readonly node: Omit<CanvasNode, "bounds">;
  readonly anchored: boolean;
  readonly children: readonly NodePlacement[];
  bounds: Rectangle;
}

function moveTree(placement: NodePlacement, delta: Point) {
  placement.bounds = translate(placement.bounds, delta);
  for (const child of placement.children) moveTree(child, delta);
}

function placeSiblings(siblings: readonly NodePlacement[], origin: Point) {
  const fixed = siblings.filter(({ anchored }) => anchored);
  const movable = siblings.filter(({ anchored }) => !anchored);
  if (!movable.length) return;
  const occupied = fixed.map(({ bounds }) => grow(bounds, 24));
  const anchor = fixed.length ? center(fixed[0].bounds) : origin;
  const columns = Math.ceil(Math.sqrt(siblings.length));
  const stepX = siblings.reduce((max, { bounds }) => Math.max(max, bounds.width), 0) + 104;
  const stepY = siblings.reduce((max, { bounds }) => Math.max(max, bounds.height), 0) + 100;
  let cell = 0;
  for (const placement of movable) {
    let candidate: Rectangle;
    do {
      const row = Math.floor(cell / columns);
      const offset = cell % columns;
      const column = row % 2 === 0 ? offset : columns - offset - 1;
      candidate = box(
        { x: anchor.x + column * stepX, y: anchor.y + row * stepY },
        placement.bounds.width, placement.bounds.height,
      );
      cell++;
    } while (occupied.some((bounds) => overlaps(bounds, candidate)));
    moveTree(placement, { x: candidate.x - placement.bounds.x, y: candidate.y - placement.bounds.y });
    occupied.push(grow(candidate, 24));
  }
}

function placeNodes(
  nodes: readonly ProjectedNode[], label: (identity: ObjectIdentity) => string, origin: Point,
) {
  const children = new Map<string | undefined, ProjectedNode[]>();
  for (const node of nodes) {
    if (node.hiddenBy) continue;
    const parent = node.container && identityKey(node.container);
    const siblings = children.get(parent) ?? [];
    siblings.push(node);
    children.set(parent, siblings);
  }

  function tree(model: ProjectedNode): NodePlacement {
    const annotations = model.selection?.annotations;
    const position = numbers(annotations, "pos");
    const name = label(model.identity);
    const [width, height] = numbers(annotations, "size") ?? [Math.max(146, Math.min(260, 58 + [...name].length * 16)), 54];
    const descendants = (children.get(identityKey(model.identity)) ?? []).map(tree);
    const point = position ? { x: position[0], y: position[1] } : { x: 0, y: 0 };
    placeSiblings(descendants, point);
    const inner = extent(descendants.map(({ bounds }) => ({ ...grow(bounds, 18), y: bounds.y - 48, height: bounds.height + 66 })));
    let bounds = box(point, width, height);
    if (inner) {
      const required = extent([bounds, inner])!;
      bounds = position
        ? box(point, 2 * Math.max(point.x - required.x, required.x + required.width - point.x),
          2 * Math.max(point.y - required.y, required.y + required.height - point.y))
        : extent([box(center(inner), width, height), inner])!;
    }
    return {
      node: { model, label: name, color: string(annotations, "color") },
      anchored: !!position || descendants.some(({ anchored }) => anchored), children: descendants, bounds,
    };
  }

  const roots = (children.get(undefined) ?? []).map(tree);
  placeSiblings(roots, origin);
  const visible = new Map<string, CanvasNode>();
  function record({ node, bounds, children }: NodePlacement) {
    visible.set(identityKey(node.model.identity), { ...node, bounds });
    children.forEach(record);
  }
  roots.forEach(record);
  return visible;
}

function port(rect: Rectangle, side: RouteSide): Point {
  const { x, y } = center(rect);
  switch (side) {
    case "top": return { x, y: rect.y };
    case "right": return { x: rect.x + rect.width, y };
    case "bottom": return { x, y: rect.y + rect.height };
    case "left": return { x: rect.x, y };
  }
}

function rim(rect: Rectangle, toward: Point): Point {
  const { x, y } = center(rect);
  const dx = toward.x - x;
  const dy = toward.y - y;
  const scale = Math.max(Math.abs(dx) / Math.max(rect.width / 2, 1), Math.abs(dy) / Math.max(rect.height / 2, 1));
  return scale ? { x: x + dx / scale, y: y + dy / scale } : port(rect, "right");
}

const portDirection: Record<RouteSide, Point> = {
  top: { x: 0, y: -1 }, right: { x: 1, y: 0 }, bottom: { x: 0, y: 1 }, left: { x: -1, y: 0 },
};

function approach(rect: Rectangle, toward: Point, reserved?: ReadonlySet<RouteSide>): Point[] {
  const point = center(rect);
  const dx = toward.x - point.x;
  const dy = toward.y - point.y;
  const horizontal = dx < 0 ? "left" : "right";
  const vertical = dy > 0 ? "bottom" : "top";
  const sides: RouteSide[] = Math.abs(dx) * rect.height >= Math.abs(dy) * rect.width
    ? [horizontal, vertical, vertical === "top" ? "bottom" : "top"]
    : [vertical, horizontal, horizontal === "left" ? "right" : "left"];
  if (!reserved?.has(sides[0])) return [rim(rect, toward)];
  const side = sides.find((candidate) => !reserved.has(candidate));
  if (!side) return [rim(rect, toward)];
  const anchor = port(rect, side);
  const direction = portDirection[side];
  return [anchor, { x: anchor.x + direction.x * 24, y: anchor.y + direction.y * 24 }];
}

function linePoints(
  from: Rectangle, to: Rectangle, route: RouteAnnotation | undefined, lane: number,
  reserved: ReadonlyMap<Rectangle, ReadonlySet<RouteSide>>,
) {
  if (route) {
    return [port(from, route.from), ...route.points.map(([x, y]) => ({ x: numeric(x.value), y: numeric(y.value) })),
      port(to, route.to)];
  }
  const a = center(from);
  const b = center(to);
  if (a.x === b.x && a.y === b.y) {
    const gutter = 26 + Math.abs(lane);
    const corner = { x: from.x + from.width + gutter, y: from.y - gutter };
    return [port(from, "right"), { x: corner.x, y: a.y }, corner, { x: b.x, y: corner.y }, port(to, "top")];
  }
  if (!lane) return [...approach(from, b, reserved.get(from)), ...approach(to, a, reserved.get(to)).reverse()];
  const distance = Math.hypot(b.x - a.x, b.y - a.y);
  const middle = {
    x: (a.x + b.x) / 2 + (a.y - b.y) / distance * lane,
    y: (a.y + b.y) / 2 + (b.x - a.x) / distance * lane,
  };
  return [...approach(from, middle, reserved.get(from)), middle, ...approach(to, middle, reserved.get(to)).reverse()];
}

/** Computes drawing coordinates from a validated projection. */
export function layoutView({ ast, graph, files }: ViewProjectionResult): CanvasLayout | null {
  if (!ast || !graph) return null;
  function label(identity: ObjectIdentity & { readonly part?: string }) {
    const name = files.get(identity.file)?.objects.get(identity.id)?.declaration.label || identity.id;
    return identity.part ? name + (identity.part === "loss" ? " · 减少" : " · 增加") : name;
  }

  const viewFrame = numbers(ast.view.annotations, "frame");
  const initialFrame = viewFrame && { x: viewFrame[0], y: viewFrame[1], width: viewFrame[2], height: viewFrame[3] };
  const origin = initialFrame ? { x: initialFrame.x + 132, y: initialFrame.y + 96 } : { x: 0, y: 0 };
  const nodes = placeNodes(graph.nodes, label, origin);
  const boundaries: Rectangle[] = [];
  function boundary(stock: Rectangle, side: "from" | "to") {
    const { x, y } = center(stock);
    const dx = (stock.width / 2 + 90) * (side === "from" ? -1 : 1);
    let bounds = box({ x: x + dx, y }, 24, 24);
    while (boundaries.some((other) => overlaps(grow(other, 18), bounds))) {
      bounds = translate(bounds, { x: 0, y: 54 });
    }
    boundaries.push(bounds);
    return bounds;
  }

  const endpoints = [
    ...graph.edges.filter(({ hidden }) => !hidden).map((model) => ({
      model, from: nodes.get(identityKey(model.visibleFrom))!.bounds, to: nodes.get(identityKey(model.visibleTo))!.bounds,
    })),
    ...graph.pipes.map((model) => {
      const from = "file" in model.from ? nodes.get(identityKey(model.from))!.bounds : undefined;
      const to = "file" in model.to ? nodes.get(identityKey(model.to))!.bounds : undefined;
      return { model, from: from ?? boundary(to!, "from"), to: to ?? boundary(from!, "to") };
    }),
  ];
  const parallel = new Map<Rectangle, Map<Rectangle, { remaining: number }>>();
  const reserved = new Map<Rectangle, Set<RouteSide>>();
  function reserve(rect: Rectangle, side: RouteSide) {
    const used = reserved.get(rect) ?? new Set<RouteSide>();
    used.add(side);
    reserved.set(rect, used);
  }
  for (const { from, to, model } of endpoints) {
    if (model.route) {
      reserve(from, model.route.from);
      reserve(to, model.route.to);
    }
    const targets = parallel.get(from) ?? new Map();
    const group = targets.get(to) ?? { remaining: 0 };
    group.remaining++;
    targets.set(to, group);
    parallel.set(from, targets);
  }
  const lines: CanvasLine[] = endpoints.map(({ model, from, to }) => {
    const group = parallel.get(from)!.get(to)!;
    const opposed = from !== to && parallel.get(to)?.has(from);
    const offset = --group.remaining * 32 + (opposed ? 24 : 0);
    const annotations = model.selection?.annotations;
    return { model, label: string(annotations, "label") ?? label(model.identity), color: string(annotations, "color"),
      points: linePoints(from, to, model.route, offset, reserved) };
  });

  const byEdge = new Map(lines.map((line) => [identityKey(line.model.identity), line]));
  const loops: CanvasLoop[] = [];
  for (const model of graph.loops) {
    const name = label(model.identity);
    const points = model.members.flatMap((member) => byEdge.get(identityKey(member))?.points ?? []);
    const area = extent(points.map((point) => ({ ...point, width: 0, height: 0 })));
    let bounds = box(area ? center(area) : origin, Math.min(250, 52 + [...name].length * 15), 36);
    while ([...nodes.values(), ...loops].some((item) => overlaps(grow(item.bounds, 8), bounds))) {
      bounds = translate(bounds, { x: 0, y: 54 });
    }
    loops.push({ model, label: name, color: string(model.selection?.annotations, "color"), bounds });
  }

  const content = extent([
    ...[...nodes.values(), ...loops].map(({ bounds }) => bounds), ...boundaries,
    ...lines.flatMap(({ points }) => points.map((point) => ({ ...point, width: 0, height: 0 }))),
  ]);
  const frame = initialFrame ?? (content ? grow(content, 66) : { x: -240, y: -160, width: 480, height: 320 });
  return {
    title: ast.view.label ?? ast.view.id, question: string(ast.view.annotations, "question"),
    frame, nodes: [...nodes.values()], lines, boundaries, loops,
  };
}
