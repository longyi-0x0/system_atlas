# System Atlas 项目架构

[首页](../README.md) · [贡献指南](../CONTRIBUTING.md) · [语言规范](spec/language.md) · [视图与画板](spec/views.md)

System Atlas 采用一个 Git 仓库管理多个包和产品。语言规则变动时，规范、实现和用例可以在同一个 PR 中审阅。各产品按自己的渠道和节奏发布，分别注明支持的语言版本。

**当前状态**　共享核心支持模型解析、引用绑定、静态校验和只读视图投影。CLI 提供只读 `validate`。共享画板与浏览器预览支持只读绘图。选中、拖动、写回与其他宿主仍按目标设计维护。

<a id="atlas"></a>

## 从总览读到具体操作

[项目模型](design/system_atlas.sysmodel)用 `element` 表示要素和归属，用 `rel` 记录有方向的关系。下面三张图按名引用同一批声明。按 v0.1 手工推导时，先找 `show`，补出关系两端，再处理展开和折叠。

| 视图 | 读图线索 | 预期画面 |
| --- | --- | --- |
| [项目总览](../system_atlas.sysview) | 从 Codex 沿 `useCli` 或 `useMcp` 进入工具，再到共享核心。右侧三个图形宿主共用画板 | 11 个要素、14 条关系 |
| [节点写回](design/writeback.sysview) | 从两份源文本读到画板，再由 `reportDrag` 跟到 `requestEdit` 和 `applyEdit`。只有当前视图收到修改 | 9 个要素（含核心边框）、10 条关系 |
| [设计维护](design/maintenance.sysview) | 沿 `designFirst` 从设计到实现。审阅发现设计缺口时走 `completeDesign`，发现实现偏差时走 `correctCode` | 5 个要素、7 条关系 |

对照两张图中的 `submitSources`。它的声明是 `rel submitSources vscode -> resolver`。总览中 `show core` 收起了核心，线指向核心。写回图展开核心，线指向其中的「解析与引用绑定」。两次选择都能追到同一个 `resolver`。写回图中的返回箭头表示传递结果，核心无须依赖宿主。

维护时按[同步规则](../CONTRIBUTING.md#design-sync)从模型 ID 查下表，也从实现路径反查设计。表中记录落地情况，视图只保存观察问题、选择和布局。

## 代码放在哪里

| 模型 ID | 实现或计划路径 | 职责 | 边界 |
| --- | --- | --- | --- |
| `core` | `packages/core/` | 解析、导入与引用、校验、回路分析、视图投影、生成文本修改 | 接收源文本和文件解析接口，不依赖 Node.js 文件系统、DOM 或编辑器 API |
| `canvas` | `packages/canvas/` | 布局、绘制、选中和拖动 | 按投影结果绘图，向宿主报告用户操作，保留模型中的真实端点 |
| `languageServer` | `packages/language-server/` | 诊断、补全、跳转和重命名 | 将核心结果转换成语言服务器协议（LSP）消息 |
| `cli`、`mcp` | `apps/cli/`、`apps/mcp/` | 命令行和 MCP 工具 | 加载文件，调用核心，返回诊断或编辑结果 |
| `vscode` | `extensions/vscode/` | 编辑器集成与 Webview 画板 | 协调当前缓冲区、撤销、保存和工作区变更 |
| `codex` | `plugins/system-atlas/` | Codex 插件、建模技能与工具配置 | 复用编写指南，通过 CLI 或 MCP 验证模型 |
| `web`、`desktop` | `apps/web/`、`apps/desktop/` | 浏览器与桌面应用 | 复用核心和画板，各自对接文件访问与存储 |
| `cases` | `examples/`、`tests/conformance/` | 可打开的多文件示例与规范一致性测试 | 记录输入和可观察的预期结果，供不同入口复用 |

核心内部先按职责分模块。宿主通过包的公开接口调用共享能力，核心不反向引用宿主。若多个应用开始复用同一组界面组件，再提取 `packages/ui/`。

<a id="validate"></a>

## 校验模型文件

首个里程碑覆盖 `.sysmodel` 的 v0.1 语言规则。由 `cliCore` 把入口文本交给共享核心。核心按[语言规范](spec/language.md)验证入口及其依赖。

| 接口 | 输入与结果 |
| --- | --- |
| `parseModel(source)` | 接收文件身份和原文，返回带源码范围的模型语法树及诊断。语法失败时语法树为空 |
| `analyzeModel(entry, loadImport)` | 接收入口和宿主提供的相对导入加载接口，返回已加载文件、声明身份、绑定后的引用、派生边、回路结果与诊断。宿主为同一实际文件提供同一身份 |
| `system-atlas validate <文件> [--json]` | 只读检查一个模型入口及其传递导入。默认使用中文诊断和汇总，`--json` 将包含 `diagnostics`、`errors`、`warnings` 的 JSON 对象写入标准输出 |

核心先解析和收集声明，再绑定导入与引用。先检查流量端点并生成派生边，随后检查注解、公式和回路。损坏的文件仍产生诊断，其余可分析的文件继续检查。模型身份由定义文件和 NFC 规范化的原始 ID 组成。解析阶段保留原文、数值字面量、文档和注解的顺序。

诊断包含代码、严重程度、文件、源码范围和消息，必要时附相关位置。范围末端不含在内，按 UTF-16 计偏移、行与列。偏移从零开始，行列从一开始。没有对应源码的 CLI 诊断可省略范围。退出码 `0` 表示通过并允许警告，`1` 表示模型错误（含导入失败），`2` 表示参数或入口读取错误。

自动验收以[现有模型用例](examples.md#model-checks)为基线。CLI 与核心共用同一套绑定和校验逻辑，测试分别核对分析结果和实际命令的输出、退出码与源文件完整性。

<a id="project-view"></a>

## 解析和投影视图

只读投影由 `resolver`、`validator` 和 `projector` 依次完成，沿用[视图规范第 1 至 4 节](spec/views.md)和模型文件的宿主加载接口。画板负责把投影转成图形、计算自动布局和走线。

视图产生式在 [parser.ts](../packages/core/src/parser.ts)，绑定和校验由 [analyzer.ts](../packages/core/src/analyzer.ts) 与 [annotations.ts](../packages/core/src/annotations.ts) 完成，[view-graph.ts](../packages/core/src/view-graph.ts) 消费校验通过的结果。

| 核心接口 | 输入与结果 |
| --- | --- |
| `parseView(source)` | 返回单个视图的语法树和诊断。保留原文、源码范围、按顺序排列的注解和走线。语法失败时语法树为空 |
| `projectView(source, loadImport, options?)` | 解析当前视图缓冲区，通过宿主加载并分析其所有模型依赖，返回视图语法树、模型文件、当前视图的依赖与引用、投影图和诊断。存在错误时图为空，警告允许显示图形 |

结果包含研究范围内的要素身份以及节点、管道、边界、边和回路。研究范围与可见图形分别由 `scope` 与 `show` 决定。每项保留模型身份和选入来源，显式项附带原 `show`，画板可据此读取本图说明和布局。隐藏节点保留 `hiddenBy`，展开边框可用节点的可见上级确定包含关系。结构边同时提供模型端点和当前图形端点，临时改用自动走线时可从原 `show` 读取原走线。宿主可提供 `isKnownIcon` 检查图标名，返回 `false` 时产生警告，由画板使用默认图标。

以[视图投影验收](examples.md#view-checks)核对图形成员、身份、折叠和诊断。

<a id="canvas-preview"></a>

## 共享画板的只读预览

`apps/web/` 提供浏览器宿主。宿主读取随预览提供的示例或用户选中的本地目录，按定义文件解析相对导入，调用 `projectView`，展示诊断和视图列表。浏览器读取目录时保留文件的相对路径，以便从不同目录引用同名文件。

`packages/canvas/` 的 `layoutView` 接收核心投影结果，返回可见图形、位置、走线和初始取景。布局按定义文件和原始 ID 关联图形及显示名。固定节点使用 `@pos` 的中心坐标，其他节点在内存中排布，展开边框扩展到能容纳可见子要素。折叠使用投影给出的可见端点。手动走线按边的中点和原折点绘制。`@frame` 指定初始取景，省略时适配内容。

`drawView` 按视口将布局结果绘制到 Canvas 2D。宿主负责切换视图、缩放、平移和复位。布局与绘制引用核心的公开类型。源文件读取和当前视口状态属于宿主。见[浏览器预览验收](examples.md#canvas-checks)。

## 一次拖动经过哪些模块

以[限水反馈图](examples.md#drought)为例，沿[写回图](design/writeback.sysview)跟踪 VS Code 中的一次拖动。用户第一次拖动 `risk` 时，视图里还没有 `show risk`。

1. **宿主**提供当前视图和模型文本，包括编辑器中尚未保存的改动。相对导入由宿主解析到统一的文件身份。
2. **核心**解析 `regulation`，推导出四个量节点和四条影响边，记录 `risk` 来自回路成员边的端点。画板据此绘制图形。
3. **画板**把拖动后的视图坐标和目标对象交给宿主。自动布局产生的其他坐标保留在内存里。
4. **核心**根据原始文本生成局部修改，给 `views/drought.sysview` 的导入添加 `risk`，再写入带 `@pos` 的 `show risk`。宿主核对文本版本并应用修改。
5. **验收**时重新打开文件，图形数量和回路极性不变，`water.sysmodel` 无差异。第二次拖动只更新已有坐标。

测试时分别核对模型内容、可见图形和写回后的文本差异。只比较画面，发现不了一次拖动是否意外改写了模型。

## 建设顺序

1. 用共享核心与 CLI 核对[模型验收用例](examples.md#model-checks)的合法结果、错误位置和警告。模型校验已落地。
2. 由共享核心解析并投影视图，用项目图和示例验收结构化结果。只读视图投影已落地。
3. 用共享画板呈现投影并验证局部写回。浏览器只读预览已落地，后续实现画板操作和写回，再接入 VS Code、Codex 和独立应用。只依赖文本与 CLI 的建模技能可以提前接入。
4. 多个编辑器需要相同语言服务时引入 LSP。AI 需要结构化查询和操作时再增加 MCP。

首个版本使用 TypeScript、pnpm workspace 和 Vitest。安装、构建和测试步骤见[贡献指南](../CONTRIBUTING.md#checks)。

如果将来规范由独立团队维护、产品需要隔离访问权限，或某个产品长期只消费稳定的公开接口，再评估拆仓。用户自己的系统模型适合留在各自项目中，本仓库维护 System Atlas 自身的设计以及用于教学和验收的示例。
