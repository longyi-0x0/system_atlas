#!/usr/bin/env node
import process from "node:process";
import { parseArgs } from "node:util";
import { analyzeModel } from "@system-atlas/core";
import type { Diagnostic, SourceFile } from "@system-atlas/core";
import { createModelLoader } from "./files.js";

const usage = [
  "用法  system-atlas validate <模型.sysmodel> [--json]",
  "",
  "校验指定模型与它导入的模型。",
  "  --json      在标准输出返回 JSON 格式的诊断和数量",
  "  -h, --help  显示帮助",
].join("\n");

interface Arguments {
  readonly json: boolean;
  readonly help?: boolean;
  readonly file?: string;
  readonly error?: string;
}

function readArguments(argv: string[]): Arguments {
  const [command, ...args] = argv;
  const terminator = argv.indexOf("--");
  const json = argv.slice(0, terminator === -1 ? argv.length : terminator).includes("--json");
  if (argv.length === 1 && (command === "--help" || command === "-h")) return { json, help: true };
  if (command !== "validate") return { json, error: "请使用 validate 命令检查模型文件" };
  try {
    const { values, positionals } = parseArgs({
      args, allowPositionals: true,
      options: { json: { type: "boolean" }, help: { type: "boolean", short: "h" } },
    });
    if (values.help) return { json, help: true };
    if (positionals.length === 1 && positionals[0].endsWith(".sysmodel")) {
      return { json, file: positionals[0] };
    }
    return { json, error: "validate 需要恰好一个 .sysmodel 文件路径" };
  } catch {
    return { json, error: "无法解析命令参数，请查看 validate --help" };
  }
}

function writeResult(diagnostics: readonly Diagnostic[], json: boolean) {
  const errors = diagnostics.filter((diagnostic) => diagnostic.severity === "error").length;
  const warnings = diagnostics.length - errors;
  if (json) {
    process.stdout.write(JSON.stringify({ diagnostics, errors, warnings }) + "\n");
    return;
  }

  for (const diagnostic of diagnostics) {
    const { file, range, severity, code, message, related } = diagnostic;
    const label = severity === "error" ? "错误" : "警告";
    const at = range ? file + ":" + range.start.line + ":" + range.start.column : file;
    process.stderr.write((at ? at + "  " : "") + label + " [" + code + "] " + message + "\n");
    for (const item of related ?? []) {
      const { line, column } = item.range.start;
      process.stderr.write("  " + item.file + ":" + line + ":" + column + "  " + item.message + "\n");
    }
  }
  const summary = errors === 0 ? "模型校验通过" : "模型校验失败";
  process.stdout.write(summary + "，" + errors + " 个错误，" + warnings + " 个警告\n");
}

async function run(argv: string[]): Promise<number> {
  const args = readArguments(argv);
  if (args.help) {
    process.stdout.write(usage + "\n");
    return 0;
  }
  if (args.file === undefined) {
    writeResult([{ code: "E_USAGE", severity: "error", message: args.error! }], args.json);
    return 2;
  }

  const loader = createModelLoader();
  let entry: SourceFile;
  try {
    entry = await loader.loadEntry(args.file);
  } catch {
    writeResult([{
      code: "E_ENTRY_IO", severity: "error", file: args.file, message: "无法读取入口 UTF-8 模型文件",
    }], args.json);
    return 2;
  }
  const result = await analyzeModel(entry, loader.loadImport);
  writeResult(result.diagnostics, args.json);
  return result.diagnostics.some((diagnostic) => diagnostic.severity === "error") ? 1 : 0;
}

process.exitCode = await run(process.argv.slice(2));
