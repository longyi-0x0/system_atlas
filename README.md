# System Atlas · 系统图集

[团队学习示例](#team) · [语言规范](docs/spec/language.md) · [视图与画板](docs/spec/views.md) · [项目架构](docs/architecture.md) · [参与贡献](CONTRIBUTING.md)

System Atlas 用一份模型描述系统，用多张画布回答不同的问题。AI 负责起草和修改源文件，人可以在画板上沿着关系阅读、切换观察尺度，也可以直接审阅文本。

**当前阶段 · 语言规范 v0.1**　共享核心支持模型解析、导入、静态校验和视图投影。命令行工具提供模型校验，浏览器通过共享画板提供只读预览。写回和插件处于设计阶段。

`.sysmodel` 定义要素、关系与动态机制。`.sysview` **一文件一视图**，保存研究问题、选择和布局。两种文件都用[命名导入](docs/spec/language.md#imports)复用已有对象，允许通过 `as` 解决重名。

<a id="validate"></a>

## 校验模型文件

在仓库根目录使用 Node.js 24 和 pnpm 10 安装依赖，构建后校验供水示例或项目自己的设计模型。

```sh
pnpm install --frozen-lockfile
pnpm build
pnpm cli validate examples/water.sysmodel
pnpm --silent cli validate docs/design/system_atlas.sysmodel --json
```

校验会读取入口和它导入的模型。默认使用中文诊断，`--json` 适合脚本读取。退出码 `0` 表示通过（可带警告），`1` 表示模型或导入错误，`2` 表示参数或入口读取错误。运行 `pnpm cli validate --help` 可查看用法。

## 在浏览器预览视图

安装锁定依赖后，在仓库根目录运行 `pnpm preview` 并打开终端给出的地址。预览默认打开「枯水期调度」。点击「打开目录」可读本地项目的 `.sysview` 和它导入的 `.sysmodel`。[预览验收](docs/examples.md#canvas-checks)

## 用 System Atlas 设计自身

从根目录的 [system_atlas.sysview](system_atlas.sysview) 读项目总览。它与[节点写回图](docs/design/writeback.sysview)、[设计维护图](docs/design/maintenance.sysview)共用[项目模型](docs/design/system_atlas.sysmodel)。现在用文本编辑器就能沿 `show` 找到同名声明，按[读图方法](docs/architecture.md#atlas)核对两张图里的同一条线。

**设计可以先行，代码不能先行。** 发现代码超前，必须在同一变更中补齐设计并核对实现。详见[设计与代码如何同步](CONTRIBUTING.md#design-sync)。

<a id="team"></a>

## 一份模型，两种读法

设想一个团队在讨论「看到分享的收益，会让成员更愿意分享吗？」在 `team.sysmodel` 里写下这个假设。

```sysmodel
/** 成员通过分享经验，减少其他人重复试错的时间。 */
@purpose("让经验能在团队内复用")
element team "团队" {
    var sharing "分享意愿"
    var reuse "经验复用次数"
    var benefit "可感知的收益"

    cause publish sharing -> reuse +
    cause saveTime reuse -> benefit +
    cause encourage benefit -> sharing +

    @assumption("成员能看到自己的分享带来了什么帮助")
    loop learning "分享带来更多分享" {
        publish
        saveTime
        encourage
    }
}
```

同目录的 `learning.sysview` 把团队设为研究范围，再用一条 `show` 选择回路。画板按规范补出三个变量和三条因果边，标记为增强回路 R。

```sysview
import { team, learning } from "./team.sysmodel"

@question("什么让分享意愿持续增强？")
view feedback "团队学习" {
    scope team
    show learning
}
```

沿箭头读一圈，就能看到这个假设要解释的机制。

> 分享意愿提高 → 经验被更多人复用 → 成员感受到更多收益 → 分享意愿进一步提高

另一张 `benefit.sysview` 可以只看最后一步。这里的文档注释解释本次观察的重点，不会改动模型中的假设。

```sysview
import { encourage } from "./team.sysmodel"

@question("成员看到收益后，分享意愿会怎样变化？")
view detail "收益与意愿" {
    /** 访谈时请成员举出一次收到复用反馈的经历。 */
    show encourage
}
```

把 `sharing` 的显示名改成「主动分享意愿」，两张图都会使用新名称。首次拖动第二张图中的这个节点，画板只在 `benefit.sysview` 中补上 `sharing` 的导入与带 `@pos` 的 `show sharing`。整个例子无需数值、单位或仿真。

## 从哪里读起

| 你要做什么 | 对应文档 |
| --- | --- |
| 看同一套供水机制如何变成全景、细节、存量图和反馈图 | [完整示例与验收用例](docs/examples.md) |
| 从两个文件引用 ID 相同的要素，并在一张图里连接它们 | [跨模型应急供水](docs/examples.md#cross-model) |
| 写模型、判断一段语法是否合法、检查回路正负 | [语言规范 v0.1](docs/spec/language.md) |
| 设计画板、从视图还原图形、把编辑写回正确的文件 | [视图与画板规范 v0.1](docs/spec/views.md) |
| 让 AI 新建或局部修改一套模型 | [编写和修改指南](docs/authoring.md) |

两份规范共同定义 v0.1。示例与指南解释规范。后续如需改变已有文本的含义，应另立版本并记录迁移方法。

## 开发与贡献

System Atlas 采用单仓库多包架构。计划让命令行工具、VS Code 扩展、Codex 插件和独立应用共用同一套模型与视图规则，各自打包发布。目录会随实现逐步建立，职责和依赖方向见[项目架构](docs/architecture.md)。

[模型校验](docs/examples.md#model-checks)和[视图投影](docs/examples.md#view-checks)已纳入自动测试。可以挑一条规则，给出能区分两种理解的最小例子，写清应看到的图形、诊断或文件差异。

- 提交问题、提案或代码前，先看[贡献指南](CONTRIBUTING.md)。编写 Git 提交信息时，遵循[中文提交信息规范](CONTRIBUTING.md#commit-message)。
- 用 AI 修改本仓库时，遵循[仓库协作规则](AGENTS.md)。只想编写自己的模型时，使用[建模指南](docs/authoring.md)。
