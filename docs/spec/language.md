# System Atlas 语言规范 v0.1

[首页](../../README.md) · [视图与画板](views.md) · [示例与验收](../examples.md) · [编写指南](../authoring.md)

本规范固定两种文件共用的词法、注解和 `.sysmodel` 的完整语法。`.sysview` 的产生式与投影规则见[视图规范](views.md)。两份文档共同构成 v0.1，文件内不写版本头。

## 1. 系统与要素

`element` 声明要素。把一个要素单独拿出来研究时，就把它看作系统。研究边界由视图选择，切换边界时对象身份不变。

```sysmodel
/** 水库调节季节性的供水波动。 */
@purpose("保障枯水期供水")
@purpose("为汛期调洪预留库容")
element reservoir "水库" {
    element pump "取水泵站"
    stock raw "原水储量"
}

element plant "净水厂"
rel supply pump -> plant "输送原水"
```

一个模型文件可以有多个并列要素，也可以只描述变量和反馈。直接写声明，无须根容器。`model`、`sys` 都不是声明关键字。领域分类由 `@type` 给出，语言不预设层级或行业。

### 对象身份

- 文件内所有显式模型声明共用一个 ID 空间，跨种类、跨层级也不能重名。允许先引用后声明，解析引用前先收集全文件的 ID。
- 对象身份由**定义它的模型文件与原始 ID** 共同确定。不同文件可以有同名 ID。把声明移到另一个文件时需要迁移引用。
- 引用使用当前文件中的 ID 或导入别名。改显示名、在同文件内移动声明或调整缩进不会改变身份。没有显示名时显示原始 ID。显示名可以重复，不能拿来查找对象。
- 嵌套给出唯一的直接归属。要素之间的包含形成森林。其他归属如管理、出资、维护用 `rel` 表达。关系、流量、因果边的方向由箭头决定，声明位置不限制端点。
- `.loss` 和 `.gain` 是仅有的派生引用。`reservoir.pump` 不是合法的层级引用。

<a id="tokens"></a>

## 2. 共用词法

源文件使用 UTF-8。下文的 EBNF 中，双引号内为固定符号，`[ ]` 表示可选，`{ }` 表示零次或多次，`( )` 用于分组，`|` 表示择一。`id`、`string`、`number`、`doc` 是词法单元。

| 单元 | 规则 |
| --- | --- |
| `id` | 首字符为 `_` 或 Unicode `XID_Start`，后续为 `_` 或 `XID_Continue`。按 NFC 规范化后区分大小写。允许中文，不允许连字符、空格和点。保留字不能作 ID |
| `string` | 双引号包围的 Unicode 文本。只允许 `\"`、`\\`、`\n`、`\r`、`\t` 五种转义。禁止字面换行和未转义的 U+0000 至 U+001F。显示名若写出，去掉首尾空白后必须非空 |
| `number` | 十进制无符号数，形式为 `[0-9]+(\.[0-9]+)?`。小数点两侧均须有数字。负号按下文的数值或表达式规则处理 |
| 空白 | 空格、制表符、CR、LF 在词法单元之间等价。按最长匹配分词，必要时用空白分隔。`->` 是一个符号。换行和缩进不划分作用域，无分号 |
| 普通注释 | `//` 至行末，`/* … */` 至首次闭合。视为空白，块注释不可嵌套 |
| `doc` | `/** … */` 是独立的文档单元，优先于普通块注释。空的 `/**/` 也算文档注释。字符串内部不识别注释 |

两种文件共享以下保留字。

```text
element rel var param input stock flow cause loop outside
import from as view scope show true false
```

`min`、`max` 只在函数调用位置有特殊意义。`loss`、`gain`、视图中的表现形式和端口名也只在相应位置解释。

### 文档与引用

```sysmodel
/**
 * 水库储存原水。
 *
 * - 取水由 [[pump]] 执行。
 * - 水量见 [[raw]]。
 */
@purpose("保障供水")
element reservoir "水库" {
    element pump "取水泵站"
    stock raw "原水储量"
}
```

每条声明最多有一段文档，写在所有注解之前。普通注释和空白不打断绑定。文档与注解只绑定紧随其后的声明，不向子级继承。文件末尾、右花括号前或其他不接受前缀的位置不能悬挂文档或注解。

读取文档时去掉定界符、首尾空白行和各行排版用的前导 `*` 及其后一个空格。保留段落和 Markdown。第一段是详情摘要，全文用于展开阅读。

行内代码和围栏代码块以外的 `[[引用]]` 使用下文的 `ref` 语法。画板以当前显示名展示链接，点击可跳到对象或派生边。链接在写下该段文档的文件中解析，支持导入别名。文档链接失效时显示原文并给出警告，不创建对象、关系或视图选择。

### 注解

```ebnf
prefix     = [ doc ] { annotation }
annotation = "@" id { "." id } [ "(" arguments ")" ]
arguments  = value { "," value } | named { "," named }
named      = id "=" value
value      = string | signed | "true" | "false" | ref
signed     = [ "-" ] number
ref        = id [ "." ( "loss" | "gain" ) ]
```

- 无参数时只写标记，如 `@external`。同一注解内不能混用位置参数和具名参数，具名键不能重复，不允许空括号和尾逗号。完整名称为 `route` 的注解只适用[视图专用产生式](views.md#layout)。
- `@org.owner(team)` 的参数是模型引用，`@org.owner("team")` 是文本。即使工具不认识注解，也必须解析其中的引用。带点的注解名属于扩展命名空间，和对象路径无关。
- 本规范及视图规范列出的注解为内置注解。必须检查目标、参数数量和类型。除标明可重复的注解外，同一内置注解在一个前缀中最多出现一次。
- 允许自定义注解。未知的单段名称给出警告，便于发现拼写错误。未知的带命名空间名称可以直接保留。扩展可以重复，必须保留名称、参数类型、内容和顺序，不得改变核心语义。例如工具可以展示 `@org.reviewed(true)`，不能据此改写回路极性。

<a id="imports"></a>

## 3. 命名导入

`.sysmodel` 和 `.sysview` 都可以在文件开头从一个或多个 `.sysmodel` 按名导入。假设 `north.sysmodel` 和 `south.sysmodel` 各自定义了 `reservoir`，第三个文件可以同时使用它们。

```sysmodel
import { reservoir as north } from "./north.sysmodel"
import { reservoir as south } from "./south.sysmodel"

rel backup north -> south "应急供水"
```

```ebnf
imports    = { importDecl }
importDecl = "import" "{" binding { "," binding } "}" "from" string
binding    = id [ "as" id ]
```

**可见性。** 每个模型中显式声明的对象均可按原始 ID 导入，包括嵌套声明和具名关系。无需 `export`。导入的名字只在当前文件生效，不会被再次导出。以本例而言，其他文件可从第三个文件导入 `backup`，要直接引用北库则从 `north.sysmodel` 导入 `reservoir`。

**本地名称。** 省略 `as` 时沿用原始 ID，指定时只引入别名。别名不改显示名，不复制对象，也不更改归属。导入名彼此不能重名，也不能遮蔽本文件的模型声明。视图自身的 ID 单独计名。同一文件内不能把同一对象直接导入两次，换别名也不行。

**派生引用。** 流量的派生边通过本地流量名访问。例如写 `import { pumping as draw } from "./water.sysmodel"` 后可用 `draw.loss`。导入列表里不能写 `pumping.loss`。

**引用解析。** 导入关系、回路或要素时，原有端点、成员和子要素仍按定义文件解析。它们可被画板自动展示，但不会因此在使用方引入同名 ID。凡源码中直接写出的跨文件引用，包括公式、注解、文档链接、`scope` 和 `show`，都要在该文件中显式导入对应名字。经不同依赖路径遇到同一对象时，按定义文件与原始 ID 合并。

**文件规则。** 路径相对写出 `import` 的文件所在目录，使用 `/`，允许 `.` 和 `..`。解析后按同一实际文件识别，必须指向可读的本地 `.sysmodel`。不允许循环导入。报错时列出构成环的文件路径。跨文件的双向关系可以放在第三个模型中，由它导入两端。

导入指令不接受文档或注解。导入列表至少有一个名字，不允许尾逗号。v0.1 不支持默认导入、通配符、转导出或导入视图。

## 4. 模型产生式

```ebnf
model       = imports { declaration }
declaration = prefix ( element | relation | quantity | flow | cause | loop )
element     = "element" id [ string ] [ "{" { declaration } "}" ]
relation    = "rel" id id "->" id [ string ] [ "{" { prefix quantity } "}" ]
quantity    = "var" id [ string ] [ "=" expression ]
            | ( "param" | "input" ) id [ string ] [ "=" signed ]
            | "stock" id [ string ]
flow        = "flow" id endpoint "->" endpoint [ string ] [ "=" expression ]
endpoint    = id | "outside"
cause       = "cause" id id "->" id polarity [ string ]
polarity    = "+" | "-" | "?"
loop        = "loop" id [ string ] "{" ref { ref } "}"
```

每条声明的第一个 `id` 都是自身 ID。`rel`、`flow`、`cause` 的显示名放在端点之后，`cause` 还须先给出极性。`loop` 体内依次列出边引用，靠空白分隔。只有 `element` 能包含任意模型声明。

| 声明 | 含义与约束 |
| --- | --- |
| `element` | 可以独立观察或继续分解的要素 |
| `rel` | 两端都必须为要素。允许自连和同端点多条关系。可拥有自己的量，例如一条线路的运能或在途货量 |
| `var` | 观察量或计算量。省略公式时可以只表达定性概念 |
| `param` | 一次研究中视作固定的参数。可给定数值 |
| `input` | 模型外部给定的输入。可给出基准值 |
| `stock` | 有记忆的存量。初值只用 `@initial` 表达 |
| `flow` | 有方向的转移及其速率，兼有连线和量两种用途 |
| `cause` | 从一个量到另一个量的有符号影响 |
| `loop` | 对已有影响边组成的闭合路径命名 |

本规范中的**量**包括 `var`、`param`、`input`、`stock` 和 `flow`。产生式 `quantity` 只包含前四种。流量有自己的端点语法。若一条运输线路还需分解为车站、轨道和人员，应将线路建成要素，再用关系连接相关要素。

### 公式

```ebnf
expression  = product { ( "+" | "-" ) product }
product     = unary { ( "*" | "/" ) unary }
unary       = "-" unary | primary
primary     = number | id | "(" expression ")"
            | ( "min" | "max" ) "(" expression "," expression ")"
```

一元负号优先，其次乘除，最后加减。同级二元运算从左至右。`min`、`max` 各取两个参数。公式中的 ID 必须指向量。表达式中不允许写单位后缀，结果单位写在声明的 `@unit` 上。

公式声明当前值之间的计算依赖。只沿有公式的 `var` 和 `flow` 追踪依赖，不得形成直接或间接的代数环。读到 `stock` 时取当前存量，不沿它的流入流出继续追踪。因此「库存 → 缺口 → 补货速率 → 库存」可以形成反馈。公式不自动生成 `cause`，也不从表达式猜测单调性。

缺少公式、初值或基准值表示未指定，不能补成零。v0.1 固定数学表达的含义，未规定仿真步长、求解器、量纲换算或时序输入格式。

## 5. 模型内置注解

表中 `text` 表示非空字符串，`n` 表示 `signed`，`id` 表示指定种类的模型引用。「全部」指任意显式模型声明。

| 写法 | 目标 | 含义 |
| --- | --- | --- |
| `@purpose(text)` | `element` | 每条写一个功能或目标，可重复。省略表示尚未说明 |
| `@type(text)` | 全部 | 领域分类，开放词汇 |
| `@tag(text, …)` | 全部 | 至少一个标签 |
| `@source(text)` | 全部 | 事实或数据出处，可重复 |
| `@assumption(text)` | 全部 | 成立条件或待核实假设，可重复 |
| `@external` | `element` | 在建模背景中标明外部参与者。仍有 ID，可被视图选入范围 |
| `@unit(text)` | 量 | 单位原文，如 `"件/小时"` |
| `@initial(n)` | `stock` | 初始存量 |
| `@range(min = n, max = n)` | 量 | 闭区间，两个键必填，顺序任意，要求下限不大于上限 |
| `@via(id)` | `flow` | 引用一条 `rel`，说明转移通过哪条结构关系发生 |
| `@delay(text)` | `cause` | 影响延迟，如 `"2 天"` 或 `"等待审批"` |

同一要素的多个 `@purpose` 按源码顺序组成列表，逐条保留。后写的目标不会覆盖前面的目标，排列顺序也不表示优先级。供水与防洪可能对水位提出不同要求，模型允许并列记录这些目标。每条只接受一个字符串，`@purpose("供水", "防洪")` 不合法。

`@range` 用于检查，已给定的初值、参数值或输入基准值越界时给出警告，不截断。`@delay` 不改变方向和极性。`@via` 只检查关系引用，泵站可以输送其所属水库的水，关系端点与存量所属要素无须逐个相等。

说明只写在 `/** … */` 中，目标只写在 `@purpose` 中。`description`、`purpose` 字段、冒号单位、`stock … = 数值`、行尾 `via` 或 `delay` 都不属于 v0.1。

## 6. 存量、影响与反馈

### 一次转移，一个流量 ID

```sysmodel
stock raw "原水"
stock clean "清水"

flow intake outside -> raw "入库"
flow pumping raw -> clean "取水净化"
flow consumption clean -> outside "用水"
```

`flow` 至少一端为存量，另一端为不同的存量或 `outside`。每个 `outside` 代表该端越过建模边界，不具有可复用的对象身份。需要区分供应商、用户等参与者时，另建要素和结构关系。

按箭头规定的正方向，存量的净变化率等于流入速率之和减去流出速率之和。上例中，原水净变化率为 `intake - pumping`，清水净变化率为 `pumping - consumption`。速率按非负方向建模，反向转移另写流量。

| 已有定义 | 派生引用 | 影响方向 | 极性 |
| --- | --- | --- | --- |
| `flow f a -> b`，`a` 为存量 | `f.loss` | `f → a` | `-` |
| `flow f a -> b`，`b` 为存量 | `f.gain` | `f → b` | `+` |

`intake.loss` 和 `consumption.gain` 不存在。派生边可以出现在回路、文档、注解引用和视图中，不能被声明、改名或反转。选中它应能定位到生成它的流量。

### 因果边

`cause` 的起点可以是任意量。终点必须是 `var` 或 `flow`。参数固定，输入外生，改变存量的机制统一经流量表示。若只知道定性影响，暂不区分积累机制，可以先用 `var`。

`+` 表示其他条件相同时，起点升高会使终点比原本更高，`-` 表示更低，`?` 表示尚不确定。正负不评价好坏。同一对量可以有不同的作用机制，各自使用独立 ID。

### 回路

```sysmodel
stock raw "原水储量"
flow pumping raw -> outside "取水速率"
var risk "缺水风险"
var restriction "限水强度"

cause warning raw -> risk -
@delay("等待调度决策")
cause decision risk -> restriction +
cause limit restriction -> pumping -

loop regulation "限水调节" {
    warning
    decision
    limit
    pumping.loss
}
```

依次解析每条 `cause` 或派生边。前一条的终点必须等于后一条的起点，最后一条的终点必须等于第一条的起点。除首尾闭合外，路径不得重复经过同一个量。单条自影响可以独立闭合。不能用要素、量、结构关系或另一个回路代替边。

已知极性时，负边数为偶数推导为增强回路 **R**，为奇数推导为平衡回路 **B**。出现任意 `?` 时结果为 **?**。不接受手填回路类型。上例按 `- + - -` 得到 B，表示限水会减缓原水下降，无法据此断言储量一定回升。

## 7. 一致性与诊断

1. 按词法和产生式识别声明，检查前缀与参数。
2. 收集各文件的显式声明并检查归属。解析导入路径，检查循环依赖、导入目标和本地命名冲突。
3. 按依赖顺序解析模型，先确定流量端点和派生边，再检查其余引用、对象种类、公式依赖和回路。最后解析视图。
4. 除明确标为警告的情况外，违反语法或静态约束均为错误，包含未解析的语义引用。错误使相应文件不符合 v0.1。警告保留原义并允许继续阅读。诊断应指出文件、位置、相关 ID 和期望，重名应同时指出两个定义，断环应指出相邻两条边。
5. 不得通过猜测同名对象、交换端点、自动补边、丢弃未知注解或重写模型来消除错误。视图错误只影响该视图。
