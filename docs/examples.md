# 从一个供水模型读出四张图

[首页](../README.md) · [语言规范](spec/language.md) · [视图与画板](spec/views.md) · [编写指南](authoring.md)

这些文件名表示示例的相对位置。下方给出完整文本和按 v0.1 规则推导的预期结果。模型文件也可在 [examples](../examples/) 中找到，并用[模型校验命令](../README.md#validate)检查。四张供水视图也在 [examples/views](../examples/views/) 中，可用浏览器[运行预览](#canvas-checks)。数值均为示意。

```text
water.sysmodel
views/
    overview.sysview
    station.sysview
    stocks.sysview
    drought.sysview
```

<a id="water-model"></a>

## 1. 供水模型

`water.sysmodel` 只记录一次泵站、取水流量与限水回路。全景图关注「谁向谁供水」，存量图关注「哪里在积累」，反馈图关注「什么会改变取水速率」。

```sysmodel
/**
 * 水库把来水暂时储存起来，[[pump]] 将原水输送到 [[plant]]。
 * 调度中心通过 [[regulation]] 调节取水。
 */
@purpose("保障枯水期持续供水")
element waterSupply "城市供水" {
    @purpose("保障枯水期供水")
    @purpose("为汛期调洪预留库容")
    @type("基础设施")
    element reservoir "水库" {
        element pump "取水泵站"

        @unit("万立方米")
        @initial(650)
        @range(min = 0, max = 1000)
        stock raw "原水储量"
    }

    element plant "净水厂" {
        @unit("万立方米")
        @initial(18)
        stock clean "清水储量"
    }

    @purpose("根据缺水风险调节取水")
    element dispatch "调度中心" {
        var risk "缺水风险"
        var restriction "限水强度"
    }

    rel supply pump -> plant "输送原水"
    rel control dispatch -> pump "下达限水指令"

    @unit("万立方米/日")
    flow intake outside -> raw "河流入库"

    /** 这里忽略输送和净化过程中的损耗。 */
    @unit("万立方米/日")
    @via(supply)
    flow pumping raw -> clean "取水净化"

    @unit("万立方米/日")
    flow consumption clean -> outside "居民用水"

    cause warning raw -> risk -

    @delay("等待调度审批")
    cause decision risk -> restriction +

    cause limit restriction -> pumping -

    /** 取水放缓后，原水消耗的速度也会下降。 */
    @assumption("泵站按调度指令执行限水")
    loop regulation "限水调节" {
        warning
        decision
        limit
        pumping.loss
    }
}
```

## 2. 四张画布

### 全景 · 谁给净水厂供水

`views/overview.sysview`

```sysview
import { waterSupply, reservoir, plant, supply } from "../water.sysmodel"

@question("供水设施之间如何连接？")
@frame(0, 0, 960, 480)
view overview "供水全景" {
    scope waterSupply

    @pos(200, 240)
    @size(200, 100)
    show reservoir

    @pos(740, 240)
    show plant

    @label("供水")
    show supply
}
```

**预期**　可见两个要素、一条线。`supply` 补出泵站后，收起的水库遮住泵站，画面显示「水库 → 净水厂」。选中这条线，详情仍显示「取水泵站 → 净水厂，输送原水」。调度中心处于研究范围内，未被选入画面。

### 细节 · 指令落到哪里

`views/station.sysview`

```sysview
import { reservoir, pump, plant, supply, control } from "../water.sysmodel"

@question("调度中心通过哪个设施改变取水？")
view station "泵站调度" {
    scope reservoir

    @expanded
    show reservoir

    @pos(280, 140)
    show pump

    @pos(680, 260)
    show plant

    @route(from.right, (480, 140), (480, 260), to.left)
    show supply

    show control
}
```

**预期**　水库边框中出现一个泵站，另有净水厂和调度中心，共四个要素。指令从调度中心指向泵站，供水线从泵站指向净水厂。两个范围外要素仍可见。移除 `@expanded` 后两条线都接到水库边框，供水线暂用自动路径。恢复展开后原有两个折点仍在。

### 存量 · 水在哪里增加或减少

`views/stocks.sysview`

```sysview
import { intake, pumping, consumption } from "../water.sysmodel"

@question("取水会怎样改变两处储量？")
view stocks "原水与清水" {
    show intake
    show pumping as pipe
    show consumption
}
```

**预期**　两处存量、三条管道、两个独立边界符号，沿水流依次为「边界 → 原水储量 → 清水储量 → 边界」。取水使原水减少、清水增加。`@via(supply)` 允许定位输水关系，无须在这张图上多画一条结构关系。

<a id="drought"></a>

### 反馈 · 限水为什么能减缓下降

`views/drought.sysview`

```sysview
import { reservoir, dispatch, regulation, raw, pumping } from "../water.sysmodel"

@question("限水如何减缓原水储量下降？")
view drought "枯水期调度" {
    scope reservoir, dispatch

    show regulation

    /** 原水不足时，先观察这一项。 */
    @pos(180, 120)
    show raw as variable

    @color("#126B70")
    show pumping as variable
}
```

**预期**　四个量节点、四条影响边、一个 B 标记。显式指定外观的两个节点各出现一次。读者从原水减少出发，可以沿下表逐步核对推理。

| 边 | 极性 | 在其他条件不变时 |
| --- | --- | --- |
| `warning` | − | 原水越少，缺水风险越高 |
| `decision` | + | 风险越高，审批后采取的限水措施越强 |
| `limit` | − | 限水越强，取水速率越低 |
| `pumping.loss` | − | 取水越慢，原水因取水而减少的速度越低 |

**混合视图试验**　只在最后一张图中追加 `show pumping as pipe`。应增加一条取水管道和一个清水存量节点。原水沿用现有节点，速率节点仍在。选中管道和速率节点都能回到同一条 `flow pumping`。没有新的模型声明。

## 3. 换到库存领域

以下从 Code Atlas 的 `Inventory.c4` 抽取补货机制，保留库存、目标、需求、响应时间和反馈。示例只描述模型，暂不涉及原项目的部署实例与场景播放。

`inventory.sysmodel`

```sysmodel
@external
element supplier "供应商"

@purpose("在需求变化时维持目标库存")
element warehouse "仓库" {
    @unit("件")
    @initial(100)
    stock onHand "在库商品"

    @unit("件")
    param target "目标库存" = 100

    @unit("小时")
    param responseTime "响应时间" = 2

    @unit("件/小时")
    input demand "需求速率" = 10

    @unit("件")
    var shortage "库存缺口" = max(0, target - onHand)

    @unit("件/小时")
    @via(restock)
    flow replenishment outside -> onHand "补货" = shortage / responseTime

    @unit("件/小时")
    flow shipment onHand -> outside "出库" = demand

    @assumption("当前库存低于目标库存")
    cause gap onHand -> shortage -
    cause orderMore shortage -> replenishment +

    loop inventoryBalance "库存补货" {
        gap
        orderMore
        replenishment.gain
    }
}

rel restock supplier -> warehouse "向仓库补货"
```

同目录的 `inventory.sysview` 可以把补货机制和出入库画在一起。

```sysview
import { warehouse, inventoryBalance, replenishment, shipment } from "./inventory.sysmodel"

@question("库存下降后，补货怎样响应？")
view inventory "补货反馈" {
    scope warehouse
    show inventoryBalance
    show replenishment as pipe
    show shipment as pipe
}
```

`restock` 是合法的前向引用。补货回路为 `- + +`，得到 B。把某一时刻的在库数取为 80 件，按公式得到缺口 20 件，补货 10 件/小时，出库 10 件/小时，瞬时净变化率为 0。这个算例也说明平衡回路不保证库存恰好等于目标。

<a id="cross-model"></a>

## 4. 两座水库共用同一个局部 ID

以下四个文件放在同一个目录。两个地区各自使用 `reservoir`，原有模型无需为联合调度而改名。

`north.sysmodel`

```sysmodel
@purpose("保障北区日常供水")
@purpose("在旱期为南区补水")
element reservoir "北库"
```

`south.sysmodel`

```sysmodel
element reservoir "南库"
```

`emergency.sysmodel` 负责描述跨区关系。两个地区的模型都无须导入对方。

```sysmodel
import { reservoir as north } from "./north.sysmodel"
import { reservoir as south } from "./south.sysmodel"

rel backup north -> south "应急供水"
```

`emergency.sysview` 单独调整北库的位置。视图可以给北库取与模型中不同的本地名。

```sysview
import { backup } from "./emergency.sysmodel"
import { reservoir as source } from "./north.sysmodel"

@question("旱期由哪座水库向南区供水？")
view emergency "跨区调度" {
    @pos(160, 120)
    show source
    show backup
}
```

**预期**　画面上只有「北库 → 南库」两个节点和一条关系。`source` 与 `backup` 的起点都指向 `north.sysmodel` 的 `reservoir`。北库只出现一次，详情按顺序列出两项目标。南库由关系补出，无须直接导入。若要固定南库的位置，应从 `south.sysmodel` 导入它，不能从 `emergency.sysmodel` 导入局部别名 `south`。

## 5. 一次只改一处

以下每项都从原始示例重新开始。错误项应定位到对应声明或引用。警告项应能继续读图。

| 对原文的单独修改 | 预期 |
| --- | --- |
| 删除北库第一条 `@purpose` | 第二条目标仍在，南库不受影响 |
| 把北库两项目标合成 `@purpose("供水", "补水")` | 错误，每条注解只接受一个目标 |
| 在应急供水图里把 `source` 及其引用改成 `upstream` | 两个节点的身份、名称和连线保持不变 |
| 在应急模型中把南库的导入别名也改为 `north` | 错误，本地名称冲突 |
| 在应急供水图中从 `emergency.sysmodel` 额外导入 `south` | 错误，导入别名不会被转导出 |
| 在 `north.sysmodel` 开头添加 `import { backup } from "./emergency.sysmodel"` | 错误，北库模型与应急模型循环导入 |
| 在任意视图文件末尾追加 `view second {}` | 错误，同一文件存在两个视图 |
| 从存量图的导入列表去掉 `pumping`，保留 `show pumping as pipe` | 错误，显式引用缺少导入 |
| 把 `pump` 的显示名改成「一号泵站」 | 两张结构图仍引用 `supply`，详情同步改名 |
| 将 `pump` 移到 `plant` 内部，保留 ID | 引用仍有效。全景图中泵站投影到净水厂，供水线两端重合，内部线隐藏 |
| 把 `decision` 的 `+` 改为 `?` | 回路极性为 ?，保留审批延迟 |
| 给 `reservoir` 增加 `@org.owner(dispatch)` | 合法扩展，保留引用和原文 |
| 把 `raw` 初值改为 1100 | 警告，超过上限，仍保留 1100 |
| 将文档中的 `[[pump]]` 改为 `[[missing]]` | 文档链接警告，不影响图上的供水线 |
| 在净水厂内再声明 `var raw` | 错误，跨层级、跨类型重复 ID |
| 将 `@via(supply)` 改为 `@via(plant)` | 错误，期望关系，实际为要素 |
| 把 `flow intake` 的起点改为 `pump` | 错误，要素不能作为流量端点 |
| 在存量图中添加 `show intake.loss` | 错误，边界侧没有流出存量的派生边 |
| 把 `regulation` 最后一项换成 `pumping.gain` | 错误，末端为 `clean`，首端为 `raw`，回路不闭合 |
| 在全景图的 `show supply` 前加 `@pos(0, 0)` | 错误，线不能指定节点中心 |
| 在存量图中再加 `show pumping` | 错误，和已有的 `as pipe` 重复 |
| 把 `@pos(200, 240)` 搬到模型里的 `element reservoir` 前 | 错误，画布坐标不能写入模型 |
| 在库存模型中把缺口公式改为 `replenishment * responseTime` | 错误，缺口和补货速率形成代数环 |

不需要流量或公式的场景见[团队学习示例](../README.md#team)。

<a id="view-checks"></a>

## 6. 视图投影验收

将第 2 节的视图按各自路径传给共享核心，并由宿主提供相对路径对应的模型原文。第 4 节的文件放在同一目录。核心返回结构化图形，供调用方核对以下结果。

| 输入或改动 | 预期结果 |
| --- | --- |
| [限水反馈图](#drought) | 四个量节点、四条影响边，按模型顺序列出回路成员并标记 B。显式位置和外观附在同一个原水节点上 |
| 在限水图中加入 `show pumping as pipe` | 管道与速率节点各出现一次，指向同一个流量声明 |
| 供水全景和泵站细节图 | 折叠时供水线接到水库，展开时接回泵站。两个状态的真实端点相同，细节图原走线可在重新展开时使用 |
| 供水存量图 | 两个存量、三条管道、两个分别归属对应管道端点的边界 |
| [跨区调度](#cross-model)中重命名 `source` 别名和它的引用 | 北库位置和真实端点身份不变。两个同名 `reservoir` 仍显示为两个节点 |
| `view blank {}` | 范围和图形为空 |
| 在已有 `show pumping` 后追加 `show pumping as pipe` | 报告重复选择并指出首次位置 |

<a id="canvas-checks"></a>

### 浏览器预览验收

在仓库根目录安装锁定依赖，运行 `pnpm preview`，打开终端给出的本地地址。侧栏提供四张供水视图及项目总览。也可选择「打开目录」，然后选择目录内任意一份 `.sysview`。

| 操作 | 预期画面 |
| --- | --- |
| 打开枯水期调度 | 四个量节点、四条带极性的影响边和一个「B 限水调节」标记。原水储量中心为 `(180, 120)`，其余三个节点自动布局 |
| 打开供水全景，再切换到泵站调度 | 全景的供水线接到收起的水库。泵站调度中的水库边框包住泵站，供水线接回泵站并经过 `(480, 140)` 和 `(480, 260)` |
| 打开原水与清水 | 两个存量、三条管道和两个独立的边界符号 |
| 在画布空白处拖动、缩放并复位 | 复位回到 `@frame` 或自动取景。模型和视图文件无差异 |

<a id="model-checks"></a>

## 7. 模型校验验收

供水、库存、跨模型应急供水和团队学习的模型均应通过校验。核心分别为限水调节、库存补货和团队学习推导出 B、B 和 R。跨模型应急供水的 `backup` 把北库连向南库，两端原始 ID 相同，定义文件不同。项目自身的[设计模型](design/system_atlas.sysmodel)也应通过校验。

每个错误和警告用例从原始输入独立修改一次。重复定义应定位两个定义，循环导入应列出环中的文件，断环应指出相邻成员。警告保留源数据。模型入口通过时 `validate` 返回 `0`，模型或导入有误时返回 `1`，参数或入口读取失败时返回 `2`。文本和 JSON 模式检查同一组诊断。运行前后模型文本一致。
