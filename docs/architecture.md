# System Atlas 项目架构

[首页](../README.md) · [贡献指南](../CONTRIBUTING.md) · [语言规范](spec/language.md) · [视图与画板](spec/views.md)

System Atlas 采用一个 Git 仓库管理多个包和产品。语言规则变动时，规范、实现和用例可以在同一个 PR 中审阅。各产品按自己的渠道和节奏发布，分别注明支持的语言版本。

**当前状态**　仓库已有规范、编写指南、纸面用例和项目设计。下表中的软件模块均待实现。目录随首个实际功能建立，暂不需要为每个模块创建独立的包。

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

| 模型 ID | 计划路径 | 职责 | 边界 |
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

## 一次拖动经过哪些模块

以[限水反馈图](examples.md#drought)为例，沿[写回图](design/writeback.sysview)跟踪 VS Code 中的一次拖动。用户第一次拖动 `risk` 时，视图里还没有 `show risk`。

1. **宿主**提供当前视图和模型文本，包括编辑器中尚未保存的改动。相对导入由宿主解析到统一的文件身份。
2. **核心**解析 `regulation`，推导出四个量节点和四条影响边，记录 `risk` 来自回路成员边的端点。画板据此绘制图形。
3. **画板**把拖动后的视图坐标和目标对象交给宿主。自动布局产生的其他坐标保留在内存里。
4. **核心**根据原始文本生成局部修改，给 `views/drought.sysview` 的导入添加 `risk`，再写入带 `@pos` 的 `show risk`。宿主核对文本版本并应用修改。
5. **验收**时重新打开文件，图形数量和回路极性不变，`water.sysmodel` 无差异。第二次拖动只更新已有坐标。

测试时分别核对模型内容、可见图形和写回后的文本差异。只比较画面，发现不了一次拖动是否意外改写了模型。

## 建设顺序

1. 从[现有验收用例](examples.md)提取多文件输入，记录合法结果、错误位置和警告。先用核心与 CLI 复现这些结果。
2. 用共享画板验证投影和局部写回，再接入 VS Code、Codex 和独立应用。只依赖文本与 CLI 的建模技能可以提前接入。
3. 多个编辑器需要相同语言服务时引入 LSP。AI 需要结构化查询和操作时再增加 MCP。

初期建议使用 TypeScript、pnpm workspace 和 Vitest。具体安装、构建和测试命令在首个可运行包加入时写入[贡献指南](../CONTRIBUTING.md)。

如果将来规范由独立团队维护、产品需要隔离访问权限，或某个产品长期只消费稳定的公开接口，再评估拆仓。用户自己的系统模型适合留在各自项目中，本仓库维护 System Atlas 自身的设计以及用于教学和验收的示例。
