import { drawView, fitViewport, layoutView } from "@system-atlas/canvas";
import type { CanvasLayout, CanvasViewport, Point } from "@system-atlas/canvas";
import { projectView } from "@system-atlas/core";
import type { Diagnostic } from "@system-atlas/core";
import "./style.css";

const samples = [
  { file: "/examples/views/drought.sysview", title: "枯水期调度" },
  { file: "/examples/views/overview.sysview", title: "供水全景" },
  { file: "/examples/views/station.sysview", title: "泵站调度" },
  { file: "/examples/views/stocks.sysview", title: "原水与清水" },
  { file: "/system_atlas.sysview", title: "项目总览" },
];
const builtInSources = import.meta.glob<string>([
  "../../../examples/views/*.sysview", "../../../examples/water.sysmodel",
  "../../../system_atlas.sysview", "../../../docs/design/system_atlas.sysmodel",
], { eager: true, query: "?raw", import: "default" });

const element = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const directory = element<HTMLInputElement>("directory");
const examples = element("examples");
const localViews = element("local-views");
const files = element("files");
const directoryError = element("directory-error");
const title = element("view-title");
const question = element("view-question");
const diagnostics = element("diagnostics");
const canvas = element<HTMLCanvasElement>("view-canvas");
const drawing = element("drawing");
const empty = element("view-empty");
const controls = element("view-controls");
const zoomLevel = element("zoom-level");
const fileLabel = element("view-file");
const summary = element("view-summary");

const context = canvas.getContext("2d");
if (!context) throw new Error("当前浏览器无法创建画布");
const brush = context;
let selected: HTMLButtonElement | undefined;
let request = 0;
let layout: CanvasLayout | null = null;
let viewport: CanvasViewport = { scale: 1, offset: { x: 0, y: 0 } };
let initialScale = 1;

function redraw() {
  const { width, height } = canvas.getBoundingClientRect();
  const pixelRatio = window.devicePixelRatio || 1;
  const pixelWidth = Math.round(width * pixelRatio);
  const pixelHeight = Math.round(height * pixelRatio);
  if (canvas.width !== pixelWidth) canvas.width = pixelWidth;
  if (canvas.height !== pixelHeight) canvas.height = pixelHeight;
  brush.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
  brush.clearRect(0, 0, width, height);
  if (layout) drawView(brush, layout, viewport);
  zoomLevel.textContent = Math.round(viewport.scale / initialScale * 100) + "%";
}

function fit() {
  if (layout) {
    const { width, height } = canvas.getBoundingClientRect();
    viewport = fitViewport(layout.frame, width, height);
    initialScale = viewport.scale;
  }
  redraw();
}

function zoom(factor: number) {
  if (!layout) return;
  const x = canvas.clientWidth / 2;
  const y = canvas.clientHeight / 2;
  const scale = Math.min(initialScale * 4, Math.max(initialScale / 4, viewport.scale * factor));
  const ratio = scale / viewport.scale;
  viewport = {
    scale, offset: { x: x - (x - viewport.offset.x) * ratio, y: y - (y - viewport.offset.y) * ratio },
  };
  redraw();
}

function pan(dx: number, dy: number) {
  if (!layout) return;
  viewport = { ...viewport, offset: { x: viewport.offset.x + dx, y: viewport.offset.y + dy } };
  redraw();
}

new ResizeObserver(fit).observe(drawing);
element("fit-view").addEventListener("click", fit);
element("zoom-in").addEventListener("click", () => zoom(1.25));
element("zoom-out").addEventListener("click", () => zoom(0.8));

let drag: (Point & { pointer: number }) | undefined;
canvas.addEventListener("pointerdown", (event) => {
  if (!layout || event.button !== 0 || drag) return;
  canvas.setPointerCapture(event.pointerId);
  canvas.classList.add("is-panning");
  drag = { x: event.clientX, y: event.clientY, pointer: event.pointerId };
});
canvas.addEventListener("pointermove", (event) => {
  if (drag?.pointer !== event.pointerId) return;
  pan(event.clientX - drag.x, event.clientY - drag.y);
  drag = { x: event.clientX, y: event.clientY, pointer: event.pointerId };
});
canvas.addEventListener("lostpointercapture", () => {
  drag = undefined;
  canvas.classList.remove("is-panning");
});
canvas.addEventListener("keydown", (event) => {
  const offsets = new Map([["ArrowLeft", [32, 0]], ["ArrowRight", [-32, 0]], ["ArrowUp", [0, 32]], ["ArrowDown", [0, -32]]]);
  const offset = offsets.get(event.key);
  if (!offset) return;
  event.preventDefault();
  pan(offset[0], offset[1]);
});

type ReadSource = (file: string) => string | Promise<string>;

function resolveImport(from: string, path: string) {
  const segments = from.split("/").slice(0, -1);
  for (const segment of path.split("/")) {
    if (!segment || segment === ".") continue;
    if (segment !== "..") segments.push(segment);
    else if (segments.length > 1) segments.pop();
    else throw new Error("导入路径超出所选目录");
  }
  return segments.join("/");
}

function showDiagnostics(items: readonly Diagnostic[]) {
  diagnostics.replaceChildren(...items.map(({ file, range, message, severity }) => {
    const item = document.createElement("li");
    const location = range ? " L" + range.start.line + ":" + range.start.column : "";
    item.textContent = (severity === "error" ? "错误" : "警告") + " · " + (file?.slice(1) ?? "") + location + " · " + message;
    item.dataset.severity = severity;
    return item;
  }));
  diagnostics.hidden = !items.length;
}

function showView(result: CanvasLayout | null, message = "") {
  layout = result;
  controls.hidden = !result?.nodes.length;
  empty.hidden = !!result?.nodes.length;
  empty.textContent = message || "画布中没有选入图形。";
  summary.textContent = result
    ? result.nodes.length + " 个节点 · " + result.lines.length + " 条连线 · " + result.loops.length + " 个回路"
    : "";
  const graphDescription = result ? [
    summary.textContent,
    result.nodes.map(({ label }) => label).join("、"),
    ...result.loops.map(({ label, model }) => model.polarity + " " + label),
  ].filter(Boolean).join("。") : "";
  canvas.setAttribute("aria-label", result ? result.title + "。" + graphDescription : "视图画布");
  fit();
}

async function openView(button: HTMLButtonElement, file: string, read: ReadSource) {
  const current = ++request;
  selected?.removeAttribute("aria-current");
  selected = button;
  selected.setAttribute("aria-current", "true");
  fileLabel.textContent = file.slice(1);
  title.textContent = button.textContent;
  question.hidden = true;
  showDiagnostics([]);
  showView(null, "正在打开视图…");
  try {
    const result = await projectView({ file, text: await read(file) }, async (from, path) => {
      const file = resolveImport(from, path);
      return { file, text: await read(file) };
    }, { isKnownIcon: () => false });
    if (current !== request) return;
    showDiagnostics(result.diagnostics);
    const view = layoutView(result);
    if (view) {
      title.textContent = view.title;
      question.textContent = view.question ?? "";
      question.hidden = !view.question;
    }
    showView(view, view ? "" : "请根据诊断检查源文件。");
  } catch (error) {
    if (current !== request) return;
    const message = error instanceof Error ? error.message : "无法读取所选文件";
    showView(null, message);
  }
}

function viewButton(file: string, name: string, read: ReadSource) {
  const button = document.createElement("button");
  button.type = "button";
  button.textContent = name;
  button.title = file.slice(1);
  button.addEventListener("click", () => void openView(button, file, read));
  return button;
}

const readBuiltIn = (file: string) => {
  const text = builtInSources["../../.." + file];
  if (text === undefined) throw new Error("找不到 " + file);
  return text;
};
examples.append(...samples.map(({ file, title }) => viewButton(file, title, readBuiltIn)));
element("open-directory").addEventListener("click", () => directory.click());
directory.addEventListener("change", () => {
  const listing = Array.from(directory.files ?? []);
  if (!listing.length) return;
  const root = listing[0].webkitRelativePath.split("/")[0];
  const sources = new Map(listing.filter(({ name }) => /\.sys(?:model|view)$/.test(name))
    .map((file) => ["/" + file.webkitRelativePath, file]));
  const views = [...sources.keys()].filter((file) => file.endsWith(".sysview")).sort();
  directory.value = "";
  directoryError.hidden = !!views.length;
  if (!views.length) {
    directoryError.textContent = "所选目录下没有 .sysview 文件。";
    return;
  }
  const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
  const readLocal = async (path: string) => {
    const file = sources.get(path);
    if (!file) throw new Error("找不到 " + path);
    return decoder.decode(await file.arrayBuffer());
  };
  files.replaceChildren(...views.map((file) => viewButton(file, file.slice(root.length + 2), readLocal)));
  element("directory-name").textContent = root;
  localViews.hidden = false;
  (files.firstElementChild as HTMLButtonElement).click();
});

(examples.firstElementChild as HTMLButtonElement).click();
