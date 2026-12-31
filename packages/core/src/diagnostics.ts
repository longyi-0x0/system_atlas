import type { Diagnostic, Position, RelatedLocation, SourceFile, SourceRange, Span } from "./types.js";

export class SourceLocations {
  private readonly lineStarts = [0];

  constructor(readonly source: SourceFile) {
    for (const newline of source.text.matchAll(/\r\n|\r|\n/g)) {
      this.lineStarts.push(newline.index + newline[0].length);
    }
  }

  private position(offset: number): Position {
    let lo = 0;
    let hi = this.lineStarts.length;
    while (hi - lo > 1) {
      const mid = Math.floor((lo + hi) / 2);
      if (this.lineStarts[mid] <= offset) lo = mid;
      else hi = mid;
    }
    return { offset, line: lo + 1, column: offset - this.lineStarts[lo] + 1 };
  }

  range(span: Span): SourceRange {
    return { start: this.position(span.start), end: this.position(span.end) };
  }

  related(span: Span, message: string): RelatedLocation {
    return { file: this.source.file, range: this.range(span), message };
  }

  diagnostic(code: string, span: Span, message: string,
             severity: Diagnostic["severity"] = "error",
             related?: readonly RelatedLocation[]): Diagnostic {
    return { code, severity, file: this.source.file, range: this.range(span), message, related };
  }
}

export class SyntaxIssue extends Error {
  constructor(readonly code: string, readonly span: Span, message: string) {
    super(message);
  }
}
