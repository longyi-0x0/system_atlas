import { SyntaxIssue } from "./diagnostics.js";
import type { Span } from "./types.js";

export const keywords = new Set([
  "element", "rel", "var", "param", "input", "stock", "flow", "cause", "loop", "outside",
  "import", "from", "as", "view", "scope", "show", "true", "false",
]);

type TokenKind = "id" | "keyword" | "string" | "number" | "doc" | "symbol" | "eof";

export interface Token extends Span {
  readonly kind: TokenKind;
  readonly value: string;
}

const escapes = new Map([['"', '"'], ["\\", "\\"], ["n", "\n"], ["r", "\r"], ["t", "\t"]]);

function readString(text: string, start: number): Token {
  let value = "";
  for (let index = start + 1; index < text.length; index++) {
    const char = text[index];
    if (char === '"') return { kind: "string", value, start, end: index + 1 };
    if (char === "\\") {
      const escaped = escapes.get(text[index + 1]);
      if (escaped === undefined) {
        throw new SyntaxIssue("E_STRING", { start: index, end: Math.min(index + 2, text.length) },
          "字符串中只允许转义双引号、反斜杠、换行、回车和制表符");
      }
      value += escaped;
      index++;
    } else {
      if (char.charCodeAt(0) < 32) {
        throw new SyntaxIssue("E_STRING", { start: index, end: index + 1 }, "字符串中不能直接写入控制字符");
      }
      value += char;
    }
  }
  throw new SyntaxIssue("E_STRING", { start, end: text.length }, "字符串缺少结束双引号");
}

export function* tokenize(text: string): Generator<Token, void> {
  const spaces = /[ \t\r\n]+/y;
  const lineComment = /\/\/[^\r\n]*/y;
  const identifier = /[_\p{XID_Start}][_\p{XID_Continue}]*/uy;
  const number = /[0-9]+(?:\.[0-9]+)?/y;
  const symbol = /->|[{}(),.@=+*\/?-]/y;
  let start = text.startsWith("\uFEFF") ? 1 : 0;

  while (start < text.length) {
    spaces.lastIndex = lineComment.lastIndex = start;
    const skip = spaces.exec(text) ?? lineComment.exec(text);
    if (skip) {
      start += skip[0].length;
      continue;
    }
    if (text.startsWith("/*", start)) {
      const close = text.indexOf("*/", start + 2);
      if (close === -1) {
        throw new SyntaxIssue("E_COMMENT", { start, end: text.length }, "块注释缺少结束符 */");
      }
      const end = close + 2;
      if (text.startsWith("/**", start)) yield { kind: "doc", value: text.slice(start, end), start, end };
      start = end;
      continue;
    }
    if (text[start] === '"') {
      const token = readString(text, start);
      yield token;
      start = token.end;
      continue;
    }
    identifier.lastIndex = number.lastIndex = symbol.lastIndex = start;
    const word = identifier.exec(text)?.[0];
    if (word !== undefined) {
      const end = start + word.length;
      const value = word.normalize("NFC");
      yield { kind: keywords.has(value) ? "keyword" : "id", value, start, end };
      start = end;
      continue;
    }
    const numeric = number.exec(text)?.[0];
    const value = numeric ?? symbol.exec(text)?.[0];
    if (value !== undefined) {
      const end = start + value.length;
      yield { kind: numeric === undefined ? "symbol" : "number", value, start, end };
      start = end;
      continue;
    }
    const unexpected = String.fromCodePoint(text.codePointAt(start)!);
    throw new SyntaxIssue("E_TOKEN", { start, end: start + unexpected.length },
      "无法识别字符 " + JSON.stringify(unexpected));
  }
  yield { kind: "eof", value: "", start, end: start };
}
