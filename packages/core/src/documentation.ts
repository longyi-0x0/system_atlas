import { parse, postprocess, preprocess } from "micromark";
import { SyntaxIssue } from "./diagnostics.js";
import { tokenize } from "./lexer.js";
import type { Documentation, Reference, Span } from "./types.js";

function docLines(raw: string, start: number) {
  const lines = Array.from(raw.slice(3, -2).matchAll(/([^\r\n]*)(?:\r\n|\r|\n|$)/g), (match) => {
    const decoration = /^[ \t]*\*(?: |$)/.exec(match[1])?.[0].length ?? 0;
    return { text: match[1].slice(decoration), offset: start + 3 + match.index + decoration };
  });
  const first = lines.findIndex((line) => line.text.trim() !== "");
  if (first === -1) return [];
  let end = lines.length;
  while (lines[end - 1].text.trim() === "") end--;
  return lines.slice(first, end);
}

export function readDocumentation(raw: string, span: Span): Documentation {
  return { text: docLines(raw, span.start).map((line) => line.text).join("\n"), span };
}

function linkReference(raw: string, span: Span): Reference | undefined {
  try {
    const tokens = [...tokenize(raw)];
    const [name, dot, part] = tokens;
    if (name.kind !== "id") return;
    if (tokens.length === 2) return { id: name.value, span };
    if (tokens.length === 4 && dot.kind === "symbol" && dot.value === "." &&
        part.kind === "id" && (part.value === "loss" || part.value === "gain")) {
      return { id: name.value, span, part: part.value };
    }
  } catch (error) {
    if (!(error instanceof SyntaxIssue)) throw error;
  }
}

export function* documentationLinks(source: string, doc: Documentation) {
  if (!doc.text.includes("[[")) return;
  const lines = docLines(source.slice(doc.span.start, doc.span.end), doc.span.start);
  const events = postprocess(parse().document().write(preprocess()(doc.text, undefined, true)));
  const code = events.flatMap(([event, token]) =>
    event === "enter" && (token.type === "codeText" || token.type === "codeFenced")
      ? [{ start: token.start.offset, end: token.end.offset }]
      : []);

  let offset = 0;
  const positions = lines.map((line) => {
    const position = { start: offset, source: line.offset };
    offset += line.text.length + 1;
    return position;
  });
  let nextLine = 0;
  const sourceOffset = (offset: number) => {
    while (nextLine + 1 < positions.length && positions[nextLine + 1].start <= offset) nextLine++;
    const line = positions[nextLine];
    return line.source + offset - line.start;
  };
  let nextCode = 0;
  for (const match of doc.text.matchAll(/\[\[([^[\]]*)\]\]/g)) {
    const start = match.index;
    const end = start + match[0].length;
    while (nextCode < code.length && code[nextCode].end <= start) nextCode++;
    if (nextCode < code.length && code[nextCode].start < end) continue;
    const span = { start: sourceOffset(start), end: sourceOffset(end) };
    yield { span, raw: match[0], reference: linkReference(match[1], span) };
  }
}
