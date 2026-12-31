import { spawnSync } from "node:child_process";
import { link, mkdtemp, readFile, readdir, rmdir, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

const executable = fileURLToPath(new URL("../../apps/cli/dist/main.js", import.meta.url));
const temporary: string[] = [];

function run(cwd: string, ...args: string[]) {
  const result = spawnSync(process.execPath, [executable, ...args], { cwd, encoding: "utf8", timeout: 5000 });
  if (result.error) throw result.error;
  return result;
}

async function setup(files: Record<string, string | Uint8Array>) {
  const dir = await mkdtemp(join(tmpdir(), "system-atlas-"));
  temporary.push(dir);
  await Promise.all(Object.entries(files).map(([name, text]) => writeFile(join(dir, name), text)));
  return dir;
}

afterEach(async () => {
  for (const dir of temporary.splice(0)) {
    for (const name of await readdir(dir)) await unlink(join(dir, name));
    await rmdir(dir);
  }
});

describe("构建后的 validate 命令", () => {
  it("读取多文件模型并输出纯 JSON，源文件字节保持一致", async () => {
    const design = '\uFEFFimport { a as origin } from "./源.sysmodel"\r\nrel r origin -> origin\r\n';
    const source = "element a";
    const dir = await setup({ "入口 模型.sysmodel": design, "源.sysmodel": source });
    const result = run(dir, "validate", "入口 模型.sysmodel", "--json");
    expect(result.status).toBe(0);
    expect(result.stderr).toBe("");
    expect(JSON.parse(result.stdout)).toEqual({ diagnostics: [], errors: 0, warnings: 0 });
    expect(await readFile(join(dir, "入口 模型.sysmodel"))).toEqual(Buffer.from(design));
    expect(await readFile(join(dir, "源.sysmodel"))).toEqual(Buffer.from(source));
  });

  it("警告可读且返回 0，JSON 保留位置", async () => {
    const dir = await setup({ "warning.sysmodel": "@range(min = 1, max = 2) input x = 0\n" });
    const text = run(dir, "validate", "warning.sysmodel");
    expect(text.status).toBe(0);
    expect(text.stdout).toContain("模型校验通过");
    expect(text.stderr).toContain("warning.sysmodel:1:36  警告 [W_RANGE]");
    const json = run(dir, "validate", "--json", "warning.sysmodel");
    expect(json.status).toBe(0);
    expect(json.stderr).toBe("");
    expect(JSON.parse(json.stdout)).toMatchObject({
      errors: 0, warnings: 1, diagnostics: [{ code: "W_RANGE", range: { start: { line: 1, column: 36 } } }],
    });
  });

  it("错误携带依赖文件位置，导入失败也返回 1", async () => {
    const dir = await setup({
      "main.sysmodel": 'import { x } from "./detail.sysmodel"',
      "detail.sysmodel": "element x\nstock x",
      "missing.sysmodel": 'import { x } from "./unavailable.sysmodel"',
    });
    const repeated = run(dir, "validate", "main.sysmodel", "--json");
    expect(repeated.status).toBe(1);
    expect(repeated.stderr).toBe("");
    expect(JSON.parse(repeated.stdout)).toMatchObject({
      errors: 1, warnings: 0,
      diagnostics: [{
        code: "E_DUPLICATE_ID", file: expect.stringContaining("detail.sysmodel"),
        related: [{ range: { start: { line: 1 } } }],
      }],
    });
    const missing = run(dir, "validate", "missing.sysmodel", "--json");
    expect(missing.status).toBe(1);
    expect(JSON.parse(missing.stdout).diagnostics[0].code).toBe("E_IMPORT_READ");
  });

  it("用实际文件身份识别经硬链接重复导入", async () => {
    const dir = await setup({
      "main.sysmodel": 'import { x } from "./a.sysmodel" import { x as alias } from "./b.sysmodel"',
      "a.sysmodel": "element x",
    });
    await link(join(dir, "a.sysmodel"), join(dir, "b.sysmodel"));
    const result = run(dir, "validate", "main.sysmodel", "--json");
    expect(result.status).toBe(1);
    expect(JSON.parse(result.stdout).diagnostics[0].code).toBe("E_IMPORT_DUPLICATE");
  });

  it("帮助或参数、入口读取失败返回相应退出码", async () => {
    const dir = await setup({ "bad.sysmodel": Uint8Array.of(0xff) });
    const help = run(dir, "validate", "--help");
    expect(help.status).toBe(0);
    expect(help.stdout).toContain("system-atlas validate");

    for (const args of [["validate"], ["validate", "view.sysview"], ["validate", "--bogus"]]) {
      const result = run(dir, ...args, "--json");
      expect(result.status).toBe(2);
      expect(result.stderr).toBe("");
      expect(JSON.parse(result.stdout).diagnostics[0].code).toBe("E_USAGE");
    }
    for (const file of ["missing.sysmodel", "bad.sysmodel"]) {
      const result = run(dir, "validate", file, "--json");
      expect(result.status).toBe(2);
      expect(JSON.parse(result.stdout).diagnostics[0].code).toBe("E_ENTRY_IO");
    }
  });
});
