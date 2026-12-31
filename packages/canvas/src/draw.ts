import type { CanvasLayout, CanvasLine, CanvasLoop, CanvasNode, Point, Rectangle } from "./layout.js";

export interface CanvasViewport {
  readonly scale: number;
  readonly offset: Point;
}

const font = 'Inter, "Microsoft YaHei UI", "PingFang SC", sans-serif';
const ink = "#1c342f";
const muted = "#49615b";
const paper = "#fbfcf9";

function rounded(context: CanvasRenderingContext2D, box: Rectangle, radius: number) {
  context.beginPath();
  context.roundRect(box.x, box.y, box.width, box.height, radius);
}

function text(
  context: CanvasRenderingContext2D, value: string, x: number, y: number, width: number, color = ink,
) {
  if (width <= 0) return;
  context.fillStyle = color;
  context.textBaseline = "middle";
  context.fillText(value.replace(/\s+/g, " "), x, y, width);
}

function drawNode(context: CanvasRenderingContext2D, node: CanvasNode) {
  const { x, y, width, height } = node.bounds;
  const { expanded, role } = node.model;
  const stock = role === "stock";
  const accent = node.color ?? (stock ? "#366994" : "#246958");
  rounded(context, node.bounds, role === "variable" ? 27 : 10);
  context.fillStyle = expanded ? "#e9f2ed" : stock ? "#ebf4fb" : paper;
  context.fill();
  context.lineWidth = expanded ? 1.2 : 1.5;
  context.strokeStyle = accent;
  context.setLineDash(expanded ? [5, 4] : []);
  context.stroke();
  context.setLineDash([]);
  context.save();
  context.clip();
  context.font = "600 15px " + font;
  context.textAlign = expanded ? "left" : "center";
  text(context, node.label, expanded ? x + 16 : x + width / 2, y + (expanded ? 23 : height / 2), width - 28);
  context.restore();
}

function route(context: CanvasRenderingContext2D, points: readonly Point[]) {
  context.beginPath();
  context.moveTo(points[0].x, points[0].y);
  for (const point of points.slice(1)) context.lineTo(point.x, point.y);
}

function arrow(context: CanvasRenderingContext2D, points: readonly Point[], size: number) {
  const tip = points[points.length - 1];
  let index = points.length - 2;
  while (index >= 0 && points[index].x === tip.x && points[index].y === tip.y) index--;
  const tail = points[index];
  if (!tail) return;
  const angle = Math.atan2(tip.y - tail.y, tip.x - tail.x);
  context.beginPath();
  context.moveTo(tip.x, tip.y);
  for (const side of [-0.54, 0.54]) {
    context.lineTo(tip.x - size * Math.cos(angle + side), tip.y - size * Math.sin(angle + side));
  }
  context.closePath();
  context.fill();
}

function drawLine(context: CanvasRenderingContext2D, line: CanvasLine) {
  const pipe = !("visibleFrom" in line.model);
  const color = line.color ?? (pipe ? "#366994" : "#44685e");
  route(context, line.points);
  context.strokeStyle = color;
  context.lineWidth = pipe ? 6 : 1.8;
  context.stroke();
  if (pipe) {
    context.strokeStyle = "#e8f2ff";
    context.lineWidth = 2;
    context.stroke();
  }
  context.fillStyle = color;
  arrow(context, line.points, pipe ? 13 : 10);
}

function drawLineLabel(context: CanvasRenderingContext2D, line: CanvasLine) {
  const polarity = "polarity" in line.model ? line.model.polarity : undefined;
  const label = polarity ? (polarity === "-" ? "−" : polarity) + "  " + line.label : line.label;
  const lengths = line.points.slice(1).map((point, index) =>
    Math.hypot(point.x - line.points[index].x, point.y - line.points[index].y));
  let half = lengths.reduce((sum, length) => sum + length, 0) / 2;
  for (const [index, length] of lengths.entries()) {
    if (length === 0) continue;
    if (half <= length) {
      const from = line.points[index];
      const to = line.points[index + 1];
      const x = from.x + (to.x - from.x) * half / length;
      const y = from.y + (to.y - from.y) * half / length;
      context.font = "600 12px " + font;
      context.textAlign = "center";
      const width = Math.min(context.measureText(label).width, 172);
      rounded(context, { x: x - width / 2 - 6, y: y - 10, width: width + 12, height: 20 }, 5);
      context.fillStyle = paper;
      context.fill();
      text(context, label, x, y + 1, width, line.color ?? muted);
      return;
    }
    half -= length;
  }
}

function drawLoop(context: CanvasRenderingContext2D, loop: CanvasLoop) {
  const { x, y, width, height } = loop.bounds;
  const accent = loop.color ?? "#246958";
  rounded(context, loop.bounds, height / 2);
  context.fillStyle = paper;
  context.fill();
  context.lineWidth = 1.2;
  context.strokeStyle = accent;
  context.stroke();
  rounded(context, { x: x + 5, y: y + 5, width: 26, height: 26 }, 13);
  context.fillStyle = accent;
  context.fill();
  context.font = "700 14px " + font;
  context.textAlign = "center";
  text(context, loop.model.polarity, x + 18, y + 18, 18, "#ffffff");
  context.font = "600 13px " + font;
  context.textAlign = "left";
  text(context, loop.label, x + 38, y + 19, width - 48);
}

export function fitViewport(frame: Rectangle, width: number, height: number): CanvasViewport {
  const scale = Math.min(1.35, Math.max(1, width - 24) / frame.width, Math.max(1, height - 24) / frame.height);
  return { scale, offset: {
    x: (width - frame.width * scale) / 2 - frame.x * scale,
    y: (height - frame.height * scale) / 2 - frame.y * scale,
  } };
}

/** Draws view coordinates into a viewport measured in CSS pixels. */
export function drawView(context: CanvasRenderingContext2D, layout: CanvasLayout, viewport: CanvasViewport) {
  context.save();
  context.translate(viewport.offset.x, viewport.offset.y);
  context.scale(viewport.scale, viewport.scale);
  for (const node of layout.nodes) if (node.model.expanded) drawNode(context, node);
  for (const line of layout.lines) drawLine(context, line);
  for (const boundary of layout.boundaries) {
    const { x, y, width, height } = boundary;
    context.beginPath();
    context.ellipse(x + width / 2, y + height / 2, width / 2, height / 2, 0, 0, 2 * Math.PI);
    context.fillStyle = "#e8f2ff";
    context.fill();
    context.strokeStyle = "#366994";
    context.lineWidth = 1.5;
    context.setLineDash([3, 2]);
    context.stroke();
    context.setLineDash([]);
  }
  for (const node of layout.nodes) if (!node.model.expanded) drawNode(context, node);
  for (const line of layout.lines) drawLineLabel(context, line);
  for (const loop of layout.loops) drawLoop(context, loop);
  context.restore();
}
