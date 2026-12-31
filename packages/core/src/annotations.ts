import type { Annotation, AnnotationValue, Declaration, NumberLiteral, Span } from "./types.js";

type Kind = Declaration["kind"];
type Report = (code: string, span: Span, message: string, severity?: "warning") => void;

export const quantities: readonly Kind[] = ["var", "param", "input", "stock", "flow"];

type Form = "text" | "texts" | "number" | "marker" | "reference" | "range";
interface Rule {
  readonly form: Form;
  readonly targets?: readonly Kind[];
  readonly repeat?: boolean;
}

const rules = new Map<string, Rule>([
  ["purpose", { form: "text", targets: ["element"], repeat: true }],
  ["type", { form: "text" }],
  ["tag", { form: "texts" }],
  ["source", { form: "text", repeat: true }],
  ["assumption", { form: "text", repeat: true }],
  ["external", { form: "marker", targets: ["element"] }],
  ["unit", { form: "text", targets: quantities }],
  ["initial", { form: "number", targets: ["stock"] }],
  ["range", { form: "range", targets: quantities }],
  ["via", { form: "reference", targets: ["flow"] }],
  ["delay", { form: "text", targets: ["cause"] }],
]);

const viewOnly = new Set(["question", "frame", "expanded", "pos", "size", "icon", "color", "label", "route"]);
const text = (value: AnnotationValue) => value.kind === "string" && value.value.trim() !== "";

const argumentForms: Record<Form, string> = {
  text: "一个非空字符串",
  texts: "一个或多个非空字符串",
  number: "一个有符号十进制数",
  marker: "无参数",
  reference: "一个关系引用",
  range: "两个具名数值 min 和 max",
};

function numberArgument(annotation: Annotation, key: string): NumberLiteral | undefined {
  const value = annotation.args.find((arg) => arg.name?.id === key)?.value;
  if (value?.kind === "number") return value;
}

function validArgs(annotation: Annotation, form: Form): boolean {
  const { args } = annotation;
  if (form === "range") {
    return args.length === 2 && !!numberArgument(annotation, "min") && !!numberArgument(annotation, "max");
  }
  if (args.some((arg) => arg.name)) return false;
  if (form === "marker") return args.length === 0;
  if (form === "texts") return args.length > 0 && args.every((arg) => text(arg.value));
  if (args.length !== 1) return false;
  const value = args[0].value;
  switch (form) {
    case "text": return text(value);
    case "number": return value.kind === "number";
    case "reference": return value.kind === "reference";
  }
}

function decimalParts(value: string) {
  const negative = value.startsWith("-");
  const [integer, fraction = ""] = (negative ? value.slice(1) : value).split(".");
  const whole = integer.replace(/^0+(?=\d)/, "");
  const decimals = fraction.replace(/0+$/, "");
  return { negative: negative && (whole !== "0" || decimals !== ""), whole, decimals };
}

/** Compare decimal text exactly, including values outside IEEE 754 range. */
function compareDecimals(left: string, right: string): number {
  const a = decimalParts(left);
  const b = decimalParts(right);
  if (a.negative !== b.negative) return a.negative ? -1 : 1;

  const compare = (x: string, y: string) => x < y ? -1 : x > y ? 1 : 0;
  const magnitude = a.whole.length - b.whole.length || compare(a.whole, b.whole) || compare(a.decimals, b.decimals);
  return a.negative ? -magnitude : magnitude;
}

export function checkAnnotations(declaration: Declaration, report: Report): void {
  const seen = new Set<string>();
  let firstValue: NumberLiteral | undefined;
  let bounds: { min: NumberLiteral; max: NumberLiteral } | undefined;
  if (declaration.kind === "param" || declaration.kind === "input") firstValue = declaration.value;

  for (const annotation of declaration.annotations) {
    const { name, span } = annotation;
    const rule = rules.get(name);
    if (viewOnly.has(name)) {
      report("E_ANNOTATION_TARGET", span, "@" + name + " 只适用于视图");
      continue;
    }
    if (!rule) {
      if (!name.includes(".")) {
        report("W_UNKNOWN_ANNOTATION", span, "未知注解 @" + name, "warning");
      }
      continue;
    }
    if (rule.targets && !rule.targets.includes(declaration.kind)) {
      report("E_ANNOTATION_TARGET", span, "@" + name + " 仅适用于 " + rule.targets.join("、"));
      continue;
    }
    if (!rule.repeat && seen.has(name)) {
      report("E_ANNOTATION_REPEAT", span, "同一声明只能使用一次 @" + name);
      continue;
    }
    seen.add(name);
    if (!validArgs(annotation, rule.form)) {
      report("E_ANNOTATION_ARGS", span, "@" + name + " 期望" + argumentForms[rule.form]);
      continue;
    }
    if (name === "initial") firstValue = annotation.args[0].value as NumberLiteral;
    if (name === "range") {
      const min = numberArgument(annotation, "min")!;
      const max = numberArgument(annotation, "max")!;
      if (compareDecimals(min.value, max.value) > 0) {
        report("E_RANGE_ORDER", span, "@" + name + " 的下限不能大于上限");
      } else {
        bounds = { min, max };
      }
    }
  }

  if (firstValue && bounds &&
      (compareDecimals(firstValue.value, bounds.min.value) < 0 ||
       compareDecimals(firstValue.value, bounds.max.value) > 0)) {
    report("W_RANGE", firstValue.span, declaration.id + " 的给定值 " + firstValue.value + " 超出 @range", "warning");
  }
}
