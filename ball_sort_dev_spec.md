# 彩球分类益智游戏（Color Ball Sort）详细程序开发规格说明书（Dev Spec）

> **文档定位**：本开发文档为 100% 脱敏、零遗漏、可直接交付三路研发团队并行编码的权威工程规格书。所有核心实体编号、数据结构、状态机、决策算法竞争样例、经济异常边界、老存档迁移契约、以及全新原创美术/音效资产生产清单均以**单一真值口径**定义。
>
> **关联文档**：
> - 产品、UI/UX、美术光影与按钮规范见 [ball_sort_design_spec.md](./ball_sort_design_spec.md)
> - 局内特效、动效与多感官反馈规范见 [ball_sort_ingame_vfx_feedback_spec.md](./ball_sort_ingame_vfx_feedback_spec.md)

---

## 1. 目标平台、技术架构与工程目录契约

### 1.1 运行平台与核心技术选型（统一验收基线）

- **目标运行环境**：移动端优先（Mobile-First Portrait `360×640` / `375×812`）并原生兼容平板横屏（`1024×768` / `1180×820`）与桌面浏览器的 **独立可离线运行 Web H5 游戏应用**。
- **推荐技术栈**：
  - **前端工程**：TypeScript（Strict 模式）+ Vite（纯静态打包，零强制后端依赖，支持 `npm run build` 一键构建与本地静态预览）。
  - **渲染引擎**：HTML5 `<canvas>` 2D（DPI 自适应 `devicePixelRatio`）或 PixiJS/Three.js 2D 管线负责核心棋盘、玻璃管、彩球抛物线与粒子对象池，配合轻量 DOM/CSS 或统一 Canvas 层实现全套 V3 模态弹窗与 HUD。
  - **音频与触觉**：Web Audio API（解码加载原创生成音频 + 降级程序化波形合成双保险）+ `navigator.vibrate`（降级静默无报错）。
  - **本地持久化**：`localStorage`（主存档）+ 内存校验快照，支持版本号驱动的自动迁移引擎（`SaveMigrationEngine`）。

### 1.2 推荐模块化架构（Clean Domain + Modular Post-Processors）

```text
src/
├── core/
│   ├── types.ts                  # 全量单一真值枚举、数据模型、存档 Schema
│   ├── constants.ts              # 几何常量、色表、时序常量、默认配置基线
│   ├── boardState.ts             # 纯逻辑盘面状态 + 精确哈希/规范化哈希
│   ├── solver.ts                 # BallSortSolver (200,000节点预算 + ScoreMove)
│   ├── shuffleRules.ts           # ShuffleRules 可选管校验与可导出重排规划
│   ├── levelGenerator.ts         # 确定性可解关卡生成器（覆盖主线/加高/日历）
│   └── postProcessors/           # 7大可插拔关卡后处理器（统一接口 IGamePostProcessor）
│       ├── questionProcessor.ts  # 问号盲球 + 17套掩码模板
│       ├── curtainProcessor.ts   # 幕布遮挡管
│       ├── frozenProcessor.ts    # 冰封球
│       ├── vineProcessor.ts      # 藤蔓锁管
│       ├── limitOutProcessor.ts  # 限出管
│       ├── magnetProcessor.ts    # 磁铁跨管传送
│       └── cookieProcessor.ts    # 幸运饼干收集
├── systems/
│   ├── gameController.ts         # 主局控、手势状态机、InFlightReservation、撤回栈
│   ├── layoutEngine.ts           # 2–15管单/双行布局、3视口自适应缩放与极限兜底
│   ├── noMoveSystem.ts           # 死局检测与 Breath / Tip / FullScreen 三策略
│   ├── difficultyAssist.ts       # 卡关重开计数、赠整管/替换备用关策略
│   ├── behavioralFeedback.ts     # 连续满管 Combo 1–5+ 判定与飞星记分
│   ├── progressionSystem.ts      # 每日挑战(840关)、7日连签、连胜宝箱、转盘、商店
│   ├── leaderboardSystem.ts      # 日榜(DLB 5档机器人) + 周榜(WLB 6段位)离线仿真引擎
│   ├── monetizationSystem.ts     # 去广告、插屏三道冷却、Banner隔离、激励视频模拟器
│   ├── audioSystem.ts            # 20路音频槽、音阶升调、语音互斥、BGM淡入
│   ├── hapticSystem.ts           # 多级触觉映射与延迟对齐调度
│   └── saveStorage.ts            # 存档读写、防重计幂等锁与老存档迁移契约
├── renderer/                     # Canvas 棋盘/球体/玻璃管/粒子对象池/皮肤切换渲染
├── ui/                           # 首页、局内V3 HUD、结算、商店、日历、榜单、设置等弹窗
└── assets/                       # 全新生成的原创美术图片与音频资源（严禁外部直链或第三方资源）
```

---

## 2. 核心元素级单一真值映射表（Single Source of Truth）

> 严禁美术、核心逻辑、渲染与存档各用一套编号！以下四向对照表为全局唯一真值：

### 2.1 彩球颜色元素真值表（ID `0..13`）

| 逻辑 ColorID | 存档编码 (Int) | 资源 Key | 中心 HEX | 左上高光 HEX | 下缘反光 HEX | 色弱几何纹样 Key | 出现起始关卡 |
| :---: | :---: | :--- | :---: | :---: | :---: | :--- | :---: |
| `0` | `0` | `empty_slot` | — | — | — | — | 空槽占位 |
| `1` | `1` | `ball_01_orange` | `#F67500` | `#F9AE69` | `#FE9E03` | `glyph_dot` (`●`) | Lv 1 |
| `2` | `2` | `ball_02_purple` | `#5C00B2` | `#9F6ACE` | `#8B0EF7` | `glyph_diamond` (`◆`) | Lv 2 |
| `3` | `3` | `ball_03_green` | `#008D00` | `#6CBC71` | `#00DD04` | `glyph_tri_up` (`▲`) | Lv 3 |
| `4` | `4` | `ball_04_red` | `#BB0000` | `#D86A6B` | `#F70B0C` | `glyph_cross` (`✚`) | Lv 5 |
| `5` | `5` | `ball_05_silver` | `#838383` | `#9A9A9A` | `#AFB0AF` | `glyph_ring` (`○`) | Lv 5 |
| `6` | `6` | `ball_06_blue` | `#0045B4` | `#6F95D1` | `#0085F4` | `glyph_slash` (`╱`) | Lv 6 |
| `7` | `7` | `ball_07_yellow` | `#E1CB00` | `#EADE69` | `#F9EA1B` | `glyph_star` (`★`) | Lv 7 |
| `8` | `8` | `ball_08_cyan` | `#00B3B3` | `#62CDCC` | `#1BF5F2` | `glyph_eq` (`═`) | Lv 9 |
| `9` | `9` | `ball_09_magenta` | `#9B0084` | `#C170B5` | `#E30BBF` | `glyph_heart` (`♥`) | Lv 20 |
| `10` | `10` | `ball_10_pink` | `#F47DE4` | `#F081E0` | `#FEA5FA` | `glyph_flower` (`✿`) | Lv 30 |
| `11` | `11` | `ball_11_lavender` | `#8885ED` | `#9F9EEF` | `#C8C4F6` | `glyph_square` (`■`) | Lv 40+ |
| `12` | `12` | `ball_12_pine` | `#00472E` | `#668D82` | `#009540` | `glyph_tri_dn` (`▼`) | Lv 55+ |
| `13` | `13` | `ball_13_brown` | `#5B2409` | `#A88B7D` | `#9B3E0F` | `glyph_hash` (`#`) | 扩展预留 |

### 2.2 槽位索引与数据存储方向契约（严禁上下颠倒！）

- **统一槽位约定**：任意试管的 `balls: BallInstance[]` 数组 **索引 `0` 为管底（Bottom）**，**索引 `balls.length - 1` 为管顶（Top）**，满管长度为 `capacity`（常规 `4`，特型加高管 `6` 或 `8`）。
- **问号盲球掩码转换契约**：`QuestionLayout` 模板（如 `[0, 1, 1, 1]`）中位置 `0` 表示**从管顶往下数第 1 颗（即顶球永远明牌 `0`）**，因此在注入 `balls` 数组时必须做下标映射：`isHidden = mask[capacity - 1 - slotIndex] === 1`（且当 `slotIndex === balls.length - 1` 时强制恒为 `false`）。

### 2.3 游戏模式、进阶变体位掩码与皮肤/特效 ID 真值表

```typescript
export enum GameMode {
  Normal = 1,          // 主线经典（4球容量，含所有进阶变体）
  Specified = 2,       // 特型加高（6球 / 8球容量）
  DailyChallenge = 3,  // 每日月历挑战
  SpecialWater = 4,    // 液态水球视觉皮肤模式（共用规则内核）
}

export enum AdditionalModeFlags {
  None      = 0,
  Question  = 1 << 0,  // 问号盲球
  Vine      = 1 << 1,  // 藤蔓锁管
  Curtain   = 1 << 2,  // 幕布遮挡管
  Frozen    = 1 << 3,  // 冰封球
  Cookie    = 1 << 4,  // 幸运饼干收集
  LimitOut  = 1 << 5,  // 限出管
  Magnet    = 1 << 6,  // 磁铁吸球（连胜奖励或特型关）
}

export enum FullTubeEffectId {
  None    = 'EFFECT_none',
  Stopper = 'EFFECT_stopper', // 默认木塞封口
  Candle  = 'EFFECT_candle',  // 蜡烛点燃特效
}

export enum LeaderboardTier {
  Bronze   = 'Bronze_1',
  Silver   = 'Silver_1',
  Gold     = 'Gold_1',
  Platinum = 'Platinum_1',
  Diamond  = 'Diamond_1',
  Master   = 'Master_1',
}
```

- **单局移动记录快照（`RecordStep` — 撤回原子性核心）**：

```typescript
export interface RecordStep {
  kind: 'move' | 'shuffle' | 'magnet';
  fromTube: number;
  toTube: number;
  count: number;                     // 本步连续移动的球数量
  colorId: number;
  revealedQuestionBallIds: string[]; // 本步移走后被揭示的问号球ID（撤回时恢复隐藏！）
  thawedFrozenDeltas: Array<{ ballId: string; prevIce: number }>;
  unlockedVineTubeIds: number[];
  unlockedCurtainTubeIds: number[];
  limitOutTubeId?: number;           // 撤回时 +1 恢复剩余可移出次数
  wasTargetCompletedAfter: boolean;  // 撤回时解除满管封口并播木塞弹飞
  shuffleSnapshot?: {                // 仅 kind === 'shuffle' 使用
    tubeIndex: number;
    prevUnfrozenOrder: BallInstance[];
  };
  magnetSnapshot?: Array<{           // 仅 kind === 'magnet' 使用
    ballId: string;
    fromTube: number;
    fromSlot: number;
  }>;
}
```

---

## 3. 核心算法精确规格、多候选竞争真值样例与防循环机制

### 3.1 核心求解器（`BallSortSolver`）精确决策树与竞争真值样例

- **状态表示与哈希**：
  - `ComputeExactHash(state)`：按管序精确编码（含冰封层数、幕布/藤蔓锁态、限出次数），用于回溯路径复现与缓存精准命中。
  - `ComputeHash(state)`：将**无状态修饰的试管按内容字典序排序**后再哈希，合并排列同构盘面，大幅加速死局判定。
- **候选生成与剪枝顺序（`BuildCandidates`）**：
  1. 遍历 `from ∈ [0, N-1]`：若 `!CanSelectSource(from)` 跳过（空管、幕布闭、藤蔓锁、限出耗尽、顶球冰封、或已满纯色管且 `!allowBreakCompletedTube`）。
  2. 计算源管顶部连续同色未冰封球数 `run = CountTopSameMovable(from)`。
  3. 调用 `DedupeEmptyTargets(state)` 标记每个容量等级下仅保留**最小下标的 1 根空管**作为合法空目标。
  4. 遍历 `to ∈ [0, N-1]`（`to != from`）：
     - 检查 `CanImport(from, to)`（目标未锁、未满、且为空管或顶色等于源顶色）；
     - 计算 `moveCount = min(run, GetRemain(to))`；
     - 若 `IsImmediateUndo(node, from, to, moveCount)` → 剪枝；
     - 若 `IsPureRelocation(state, from, to, moveCount)`（源管内全部球同色且无隐藏/锁修饰，且目标为空管）→ 剪枝；
     - 调用 `ScoreMove(state, from, to, moveCount)` 计算优先级分。
  5. **排序与平局打破（Tie-Breaker）**：按 `(score DESC, from ASC, to ASC)` 确定性排序。
- **精确评分公式 `ScoreMove(state, from, to, moveCount)`**：
  ```typescript
  function scoreMove(state: BoardState, from: number, to: number, moveCount: number): number {
    const toCount = state.getCount(to);
    if (toCount >= 1 && state.getTopColor(to) === state.getTopColor(from)) {
      const base = (toCount + moveCount >= state.getCapacity(to)) ? 150 : 50;
      return base + moveCount;
    }
    if (state.isEmpty(to)) {
      return 10 + moveCount;
    }
    if (state.isTopFrozen(to)) {
      return 5 + moveCount;
    }
    return moveCount;
  }
  ```

- **多候选同场竞争真值胜出样例（强制单元测试用例）**：
  - 设定 `capacity = 4`，当前盘面 5 根管（底→顶）：
    - `T0: [2, 1, 1]`（顶色 `1`，连数 `2`）
    - `T1: [1, 1]`（顶色 `1`，余量 `2`）
    - `T2: [3, 1]`（顶色 `1`，余量 `2`）
    - `T3: []`（空管）
    - `T4: []`（空管，与 `T3` 等价被 `DedupeEmptyTargets` 裁剪）
  - 同场合法候选得分与最终胜出顺序：
    1. **`T0 → T1`（移 2 枚色 1）**：`toCount(2) + moveCount(2) == 4` 直接集满整管 → **`150 + 2 = 152`（绝对胜出，Rank #1）**
    2. **`T0 → T2`（移 2 枚色 1）**：同色堆叠未满 → **`50 + 2 = 52`（Rank #2）**
    3. **`T1 → T2`（移 2 枚色 1）**：同色堆叠未满 → **`50 + 2 = 52`**；与 `T0 → T2` 同分，触发 **Tie-Breaker（`from ASC`：`0 < 1`）** → **`T0 → T2` 严格胜过 `T1 → T2`（Rank #3）**
    4. **`T2 → T1`（移 1 枚色 1）**：同色堆叠未满 → **`50 + 1 = 51`（Rank #4）**
    5. **`T0 → T3`（移 2 枚色 1 至空管）**：非纯平移（`T0` 底部压着色 `2`）→ **`10 + 2 = 12`（Rank #5）**
    6. **`T1 → T3`**：因 `T1` 全管纯色 `1`，被 `IsPureRelocation` **直接剪枝淘汰**！
    7. **`* → T4`**：因 `T4` 与 `T3` 为同容量空管，被 `DedupeEmptyTargets` **直接剪枝淘汰**！
- **防循环与预算兜底（Anti-Loop）**：
  - 搜索树维护规范化状态集合 `visited: Set<bigint>`（全局本次搜索内永不重入同构盘面）+ 单步直反检测 `IsImmediateUndo`；
  - 达到 `200,000` 节点预算仍未找到解时返回 `BudgetExceeded`（**不误报死局**，避免复杂高色关误弹死局窗）；仅当搜索空间穷尽且无解（`ExhaustedUnsolvable`）或完全零合法移动（`ZeroLegalMoves`）时，才触发 `NoMoveSystem`！

### 3.2 确定性可解关卡生成算法（覆盖主线、加高、每日挑战）

> 为确保离线仓库轻量、零版权隐患且支持无限关扩展，工程内置「可复现种子 + 反向打乱 + 求解器双验」的确定性关卡生成器：

1. **难度参数表（严格复现锯齿波心流曲线）**：
   - `Lv 1`：`1` 色，`2` 管（`[1,1,1]`, `[1]`），`cap=4`，`1` 步教学。
   - `Lv 2`：`2` 色，`3` 管（`1` 空管），`cap=4`，最优步数 `6–8`。
   - `Lv 3–4`：`3` 色，`5` 管（`2` 空管），`cap=4`，最优步数 `9–12`。
   - `Lv 5`：`5` 色，`7` 管（`2` 空管），`cap=4`。
   - `Lv 6`：`6` 色，`8` 管（`2` 空管），`cap=4`。
   - `Lv 7–8`：`7` 色，`9` 管（`2` 空管），`cap=4`。
   - `Lv 9–19`：`6–8` 色锯齿波交替（每 3 关回落 1 色释放压力）+ `2` 空管。
   - `Lv 20–500`：`8–12` 色递增 + `2` 空管（每 30 关安排 1 关 `3` 空管解压福利关）。
   - `Lv 501+`：`9` 色（舒缓关）与 `12` 色（挑战关）按 `1:1` 节律循环，最优步数控制在 `24–42` 步。
   - **每日挑战（DailyChallenge）**：按当月日期 `day ∈ [1..31]` 映射难度阶梯（前 8 天 `5` 色、9–16 天 `7` 色、17–24 天 `9` 色、25–31 天 `11` 色，固定 `2` 空管），使用 `hash(year, month, day)` 作为 PRNG 种子确保全球同日同题。
   - **特型加高（Specified）**：`cap = 6`（`5–10` 色 + `2` 空管）与 `cap = 8`（`4–12` 色 + `2` 空管）交替穿插。
2. **必解与去平庸双校验**：
   - 生成时先构造目标已完成态再做受控反向拆散，或按色块随机分装后用 `BallSortSolver` 验证：必须满足 `Solvable == true`、无初始已满纯色管（Lv1 除外）、且最优步数落入目标难度区间 `[minSteps, maxSteps]`；校验失败自动递增子种子重算。

### 3.3 离线双榜单智能机器人仿真算法（DLB & WLB）

- **日榜（Daily Leaderboard, DLB）**：
  - 6 档段位（`tier 1..6`），每组 `49` 名机器人按 5 档能力 `R1..R5` 分配人数：
    - Tier 1 (`Bronze`): `[29, 15, 4, 1, 0]`, 目标基线 `L=15, L_top=23, chase_count=1`
    - Tier 2 (`Silver`): `[27, 14, 5, 2, 1]`, `L=25, L_top=35, chase_count=1`
    - Tier 3 (`Gold`): `[23, 16, 6, 3, 1]`, `L=35, L_top=42, chase_count=1`
    - Tier 4 (`Platinum`): `[20, 16, 8, 3, 2]`, `L=40, L_top=52, chase_count=2`
    - Tier 5 (`Diamond`): `[17, 16, 10, 4, 2]`, `L=46, L_top=60, chase_count=2`
    - Tier 6 (`Master`): `[13, 16, 11, 6, 3]`, `L=66, L_top=78, chase_count=3`
  - 5 档能力单周期加分规则（离线每 `30` 分钟结算 `1` 次周期）：
    - `R1`: `p=0.10`, `+[4..6]` | `R2`: `p=0.30`, `+[6..8]` | `R3`: `p=0.50`, `+[8..10]` | `R4`: `p=0.70`, `+[10..14]` | `R5`: `p=0.85`, `+[14..18]`
  - **体验保护钳位**：若玩家超过 `idle_lead_limit = 4` 个周期未活跃，机器人停止拉开过大差距；当玩家处于冲刺前列时，高概率（`top_below_probability = 0.9`）让追赶组机器人维持在玩家略下方制造紧张又可控的夺冠爽感。
- **周榜（Weekly Leaderboard, WLB）**：
  - 每周 `56` 个刷新时间片（每 `3` 小时 1 槽），基准周胜场 `85`，各段位系数：`Bronze 0.5×`（区间 `[36.5, 48.5]`）、`Silver 0.6×`（`[45, 57]`）、`Gold 0.8×`（`[62, 74]`）、`Platinum 1.0×`（`[73, 97]`）、`Diamond 1.2×`（`[90, 114]`）、`Master 1.4×`（`[107, 131]`），叠乘 `[0.7, 1.3]` 随机因子。

---

## 4. 经济异常边界、全广告位可测路径与老存档迁移契约

### 4.1 经济、道具与中断异常边界全覆盖

| 边界场景 | 确定性工程处理规则 |
| :--- | :--- |
| **撤回（Undo）返还契约** | 撤回仅还原盘面棋子、步数记录与变体状态（问号/冰封/藤蔓/限出/洗牌），**绝不返还**已消耗的撤回次数、不返还已看广告、不倒退局内总耗时计时器，且不重置已触发的防卡关重开计数 |
| **加管上限与重开保留** | 常规单关最多额外加管 `2` 次（`ResolveCanAddMoreTube`）；玩家点击「重开本关」时，常规手动添加的临时空管清零重置，若本关处于「动态难度替换关」流程，则按 `ResolveReplaceInheritAddTubeDepth` 继承已获辅助深度 |
| **道具/每日刷新时间基准** | 每日挑战日历、7 日连签、日榜与动态难度日上限统一采用「本地自然日 `YYYY-MM-DD`（有服务端时钟时优先采用 `ServerTimeClock` 偏差修正）」；严禁跨午夜出现负倒计时或重复领奖 |
| **无可用目标 vs 无解死局双分支** | ① **洗牌无合法管**：所有管均已满/空/单色/全冰封，点击洗牌按钮直接禁用或弹 Toast「当前没有可重排的试管」，**绝不扣次数、绝不拉起广告**；② **棋盘无解死局**：区分「零合法步（立即触发 `NoMove`）」与「仍有合法步但求解器穷尽无解（延迟 `1000 ms` 温和呼吸提示）」双分支 |
| **刷新/杀进程/断网防重计（幂等锁）** | 通关发奖（金币/连胜/日历皇冠/榜单加分）写入带有唯一 `levelSessionId` 的幂等标记；在结算弹窗展示期间刷新页面或重复点击「下一关」按钮，通过 `claimedSessionIds` 校验**严格防止重复加关、重复加金币、重复叠加连胜** |
| **广告加载失败/中途关闭回退** | 激励视频点击后进入 `Pending` 态并锁按钮；若返回 `Cancelled / Failed / Timeout`，原状释放按钮并弹轻提示，**零道具发放、零次数扣除、不触发 `rv_offtime` 冷却** |

### 4.2 全广告位可测路径与状态隔离（QA 验收脚本契约）

开发版/演示版内置轻量 **Mock Ad Adapter（可由调试面板切换模拟：正常播放 `1.5s` / 中途关闭 / 加载失败 / 已购去广告）**，确保以下 5 类广告位 100% 可复现测试：

1. **底部 Banner**：完成 Lv1 进入 Lv2 时自动出现在底部 `240px @ 1080w` 隔离带；打开结算页或购买「去广告」后立即隐藏。
2. **过关前插屏（`show_beforenext`）**：通主线第 1–5 关绝不触发；通第 6 关点击「Next」时首次触发；紧接着通第 7 关（间隔 `< 60 s`）因 `show_gap_s` 冷却不触发；等待 `> 60 s` 后通第 8 关再次触发。
3. **激励保护期隔离（`rv_offtime = 60 s`）**：在第 6 关局内观看 1 次激励视频领加管，30 秒后通关点「Next」→ 必须被 `rv_offtime` 拦截**不弹插屏**！
4. **重开插屏（`game_replay`）**：通满 5 关且冷却就绪后，局内点击重开可触发。
5. **7 处激励视频点位**：撤回耗尽刷新、加管为 0、洗牌为 0、跳过关、皮肤商店广告解锁、日历补签/连签挽回、转盘追加次数/结算金币翻倍——每处点击均冻结计时与静音 BGM，仅在模拟 `OnRewardGranted` 后原子生效。

### 4.3 老存档迁移与用户手动设置持久化契约

- 存档根对象必须携带 `schemaVersion: number`（当前基准 `schemaVersion = 3`）及独立的 `userManualOverrides: Record<string, boolean>` 字段：
  - **字段迁移动作（`MigrateInt / MigrateString`）**：启动时按版本链 `v1 → v2 → v3` 顺序执行一次性迁移（例如将旧版单轨 `wholeTubeState` 迁入 `difficultyAssistState`、为老用户保留原有已解锁皮肤与进度、不强制覆盖老用户已选主题）。
  - **默认值变更 vs 用户手动改回**：远程配置或版本升级变更默认值（如 `vibration_on` 或 `music_config.enable`）时，仅作用于 `userManualOverrides[key] !== true` 的用户；一旦用户在设置页手动切换过某项开关，立即写入 `userManualOverrides[key] = true` 并持久化，**重启或远程配置刷新后永不被新默认值覆写**！

---

## 5. 原创美术与音频资产生产清单（内置生图 / tuzi 强制指令）

> **强制红线**：所有视觉美术与音频资产 **必须 100% 全新原创制作**，**严禁复用或抄袭任何第三方原包素材或外部盗链**。三路研发团队须使用 **内置生图工具（`image-generator`）或 `tuzi` 生图接口** 生成高品质原创视觉纹理，并结合程序化 Canvas 精修 / Web Audio 合成 / CC0 / TTS 产出全套音频！

### 5.1 美术素材生成清单（Built-in Image Gen / `tuzi`）

| 资产组 | 数量 | 目标尺寸与格式 | 风格与生成提示词要点 |
| :--- | :---: | :--- | :--- |
| **1. 核心主题背景图（6 套代表主题）** | `6` 张 | `1080×1920` WEBP | **V2：程序化矢量生成（`tools/vector_art.py`），不使用生图**。「上半 65% 零噪点丝滑渐变 + 仅底部 35% 扁平矢量剪影」：午夜星穹 `#130F3A→#110E37→#0E0C33` + 7 颗极淡四角星；薄荷 `#57C9A3→#8FE7C3` + 底部山峦/松树剪影 `#266559/#1A5047`；石墨 `#363636` + `rgba(255,255,255,0.035)` 细网格；海域 / 晚霞 / 极光同构图。棋盘区 0 杂物、0 高饱和圆点 |
| **2. 试管管皮（默认 + 3 款可解锁）** | `4` 套 | 局内：Canvas 矢量路径实时绘制；商店缩略图 `256×968` 透明 PNG | **V2：极简 2D 细描边纯透明矢量管**。U 型圆底 + 圆角平口扁胶囊横唇（外扩 `6%`，无透视椭圆口）。背板（球后）：深色主题 `rgba(12,10,42,0.28)` / 浅色 `rgba(18,36,48,0.14)` + 贴壁极细内阴影，中部 100% 透明；前景（球前）：仅管壁描边（默认 `#7D8DB2`、外沿高光 `#99A9CE`，线宽管宽 `3.2%`）与唇边，**禁止白色竖向反光条 / 磨砂白雾 / 9-Slice 玻璃贴图**。磨砂 = 贴壁内细线、烧瓶 = 双唇 + 刻度、水晶柱 = 平底圆角 |
| **3. 13 色糖果球（+ 问号/冰封/磁铁/饼干覆盖层）** | `13` 色 + `4` 特殊态 | 单球 `256×256` 透明 PNG（4× 超采样矢量精绘） | **V2：零脏暗部 2D 糖果球，严禁陶瓷明暗贴图（`ball_shade` 已移除）**。`center→rim` 渐变（下半外缘更亮更纯）+ 底部 30% `rim` 亮月牙 alpha `0.78` + 左上 `10:30` 双纯白锐利高光（主：`208°–238°`、`0.68R`、厚 `13%D`；次：`190°`、`0.68R`、直径 `6%D`；`#FFF` alpha `0.92`、`~1.5px` 柔边）；浅色主题外缘 `1.5px rgba(15,30,45,0.24)`。覆盖层（`?` / 冰晶 2 阶 / 磁铁 / 饼干）沿用原创生图抠图 |
| **4. 满管封口特效与障碍装饰** | `5` 张 | `256×256` 透明 PNG | 软木塞（Stopper）、带火焰生日蜡烛（Candle）、绿色缠绕藤蔓（Vine）、丝绒神秘幕布（Curtain）、皇冠奖杯与连胜宝箱（Chest） |
| **5. 3D 糖果 UI 按钮与核心图标** | `1` 套 CSS 按钮 + SVG / PNG 图标 | CSS 渐变按钮 + 内联 SVG（撤回 / 洗牌 / 加管 / 重开 / 设置）+ `128×128` PNG 图标 | **V2 胖圆软糖果风**（设计规范 3.5 节）：主按钮圆角 `26px`、平滑高光渐变 + 同色圆润软底边 + 左上「亮色高光豆」`rgba(255,255,255,0.42)`；道具/顶栏 Squircle `24%` 淡亮紫 `#8A83F5→#756CE8` 底边 `#4C41B5` + 洁白粗线矢量图标 + 立体红/白角标；跳过、金币、皇冠、星星、AD 徽标沿用原创 PNG |

### 5.2 音频资产生产清单（Web Audio 合成 / 原创 TTS / CC0）

| 资产组 | 数量 | 格式与规格 | 制作方式与手感要点 |
| :--- | :---: | :--- | :--- |
| **1. 核心操作与里程碑 SFX** | `14` 条 | `.mp3` / `.ogg` 或 Web Audio 零延迟合成（44.1kHz Mono） | `pipe_clk`（15ms 轻木滴）、`ball`（60ms 玻璃弹珠落脆响，支持音阶升调）、`btnclk`（120ms 柔和点击）、`undo`（300ms 倒带滑音）、`add_pipe`（600ms 玻璃叮咚）、`pipe_success`（1.2s 明亮和弦）、`success`（1.4s 通关凯旋）、`collect_coin`、`vine`、`curtain_open`、`ice_crack`、`water_splash`、`limit_vine_break`、`invalid_bump` |
| **2. 5 阶连续满管夸奖语音** | `5` 条 | `.mp3` / `.ogg`（48kHz Mono） | 温暖富有磁性的英文休闲男声/女声配音（可用 TTS 或内置音频生成）：`Good!`、`Amazing!`、`Excellent!`、`Unbelievable!`、`Perfect!` |
| **3. 舒缓钢琴背景循环 BGM** | `1` 首 | `.mp3` / `.ogg`（无缝循环，60–140s） | 温柔疗愈的轻节奏钢琴独奏，无刺耳高频，默认混音 `-10 dB` |

---

## 6. 三路并行开发共用验收门禁（Common Acceptance Gates）

所有分支（`feat/gpt-dev`、`feat/claude-dev`、`feat/gem-dev`）交付前必须通过以下 **10 项共用验收门禁**：

1. **零报错启动与构建**：`npm install && npm run build` 零 TypeScript 错误、零构建报错，打开构建产物即可直接离线游玩。
2. **核心玩法 100% 闭环**：完整可玩主线关卡（至少 Lv1–Lv50+ 完整曲线及无限续关）、6/8 球加高特型关、每日挑战月历、以及 7 大进阶玩法变体（问号盲球/幕布/冰封/藤蔓/限出/磁铁/幸运饼干）均可在局内或体验入口验证体验。
3. **手感与并发队列达标**：实现 `InFlightReservation` 非阻塞连点队列、多球连续抛物线 `45 ms` 交错连跳、无缝切选、二指防误触以及全套 9 节点手势状态机。
4. **核心算法真值单测通过**：提供 `BallSortSolver`（含第 3.1 节多候选竞争真值测试用例）、`ShuffleRules`、`BehavioralFeedbackRules`、`SaveMigration` 与 `IadsConfigV2` 冷却逻辑的自动化单元测试并全部绿灯通过。
5. **全套局内动效与多感官反馈**：木塞/蜡烛满管封口（精确 `+360 ms` 粒子与震动对齐）、5 阶连击夸奖（语音互斥）、满管飞星到 HUD、升调落球音阶、死局三策略呼吸/气泡/全屏提示完整可用。
6. **外围留存系统完整不缺项**：四维皮肤商店（管/球/背景/满管特效，含深浅主题极性切换与色弱纹样开关）、每日挑战月历、7 日连签（含断签挽回）、连胜宝箱（含 3 连胜磁铁奖励与 >4 步重开警告）、日榜 + 周榜离线机器人仿真、幸运转盘与设置页完整可交互。
7. **三视口响应式零重叠验收**：在 `360×640`、`375×812`、`1024×768` 下逐一截图验收，确认 15 管及 8 球加高极值板面无裁切、无互遮、点击热区达标。
8. **商业化与冷却可测**：内置 QA 调试抽屉（可一键跳关、切换任意变体玩法、模拟广告播放/失败、重置连签/日榜时间、验证 60s 插屏冷却与去广告开关）。
9. **原创资产与零第三方泄漏**：全部美术图（内置生图/`tuzi` 生成）与音频均为全新原创，仓库内零第三方名称/包名/域名/外部盗链残留。
10. **文档与参数一致**：所有运行时常量与 `ball_sort_design_spec.md`、`ball_sort_ingame_vfx_feedback_spec.md` 及本开发文档保持 100% 一致，无自相矛盾。
