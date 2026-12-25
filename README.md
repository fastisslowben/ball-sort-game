# Color Ball Sort — 彩球分类益智游戏三路并行研发仓库

本仓库为 **彩球分类益智游戏（Color Ball Sort）** 的统一脱敏需求与设计规范基线仓库。所有规格文档已完成 100% 原创脱敏与工程参数交叉一致性校验，供三路研发团队基于同一初始提交（`main`）在各自专属分支上并行独立开发与横向对比验收。

---

## 1. 核心文档索引（单一真值基线）

| 文档 | 职责与核心内容 |
| :--- | :--- |
| [ball_sort_design_spec.md](./ball_sort_design_spec.md) | **完整产品、UI/UX 与美术设计规范**：核心体验与 10 项架构取舍、通用 UI/UX 规范、三视口 CSS px 极限验算、光线/12 色光学色表/多主题极性翻转/3D 按钮光学解剖、外围留存系统（四维主题商店/每日挑战/7 日连签/连胜宝箱/日榜与周榜/转盘）、棋盘几何与 9 节点手势状态机、算法导演与商业化边界 |
| [ball_sort_ingame_vfx_feedback_spec.md](./ball_sort_ingame_vfx_feedback_spec.md) | **局内特效、动效与多感官反馈规范**：`0 ms → 1620 ms` 五轨并行时序图、选管/多球抛物线/撤回运动学、合法落点与死局三策略提示、木塞/蜡烛满管特效、加管与洗牌动效、5 阶连续满管夸奖与 7 大变体特效、相机微震/触觉震动、20 路音频混音与升调音阶、对象池与 QA 门禁 |
| [ball_sort_dev_spec.md](./ball_sort_dev_spec.md) | **详细程序开发规格说明书**：Web H5（TypeScript + Vite + Canvas/WebGL）技术栈与模块架构、单一真值四向映射表、精确求解器/洗牌/生成/双榜机器人算法与多候选竞争真值样例、经济异常边界与全广告位可测路径、老存档迁移契约、原创美术与音频生产清单、10 项共用验收门禁 |

---

## 2. 三分支并行开发分工

三条开发分支均从 `main` 的同一初始规格提交切出，互不干扰，各自独立完成端到端实现（含源码、自动化单元测试、原创美术与音频资产、以及可独立构建运行的 Web H5 产物）：

| 分支名 | 负责团队 | 共同起点 | 交付要求 |
| :--- | :--- | :--- | :--- |
| **`feat/gpt-dev`** | GPT 开发团队 | `main` 初始提交 | 按三份规范完成全功能实现、单测、三视口自检与原创资产生成 |
| **`feat/claude-dev`** | Claude 开发团队 | `main` 初始提交 | 按三份规范完成全功能实现、单测、三视口自检与原创资产生成 |
| **`feat/gem-dev`** | Gem 开发团队 | `main` 初始提交 | 按三份规范完成全功能实现、单测、三视口自检与原创资产生成 |

---

## 3. 资产与合规硬约束

1. **100% 原创美术与音频**：所有背景主题图、玻璃试管、12 色高光球体、特殊障碍覆盖层、3D 按钮与 UI 图标必须使用 **内置生图工具或 `tuzi` 生图接口** 原创生成（可结合 Canvas 精修）；所有音效、5 阶夸奖语音与舒缓钢琴 BGM 必须采用 Web Audio 合成、CC0 或原创 TTS 生成。
2. **零外部依赖与零侵权**：严禁引用任何第三方商业包体素材、直链或标识信息；应用须支持 `npm install && npm run build` 本地一键构建并完全离线可玩。
3. **统一验收标准**：所有分支须完整通过 [ball_sort_dev_spec.md](./ball_sort_dev_spec.md) 第 6 节定义的 **10 项共用验收门禁**（含 `360×640`、`375×812`、`1024×768` 三视口布局验证与核心求解器/冷却/存档迁移单元测试绿灯）。

---

## 4. `feat/claude-dev` 实现说明（Claude 分支）

### 4.1 本地试玩 / 构建 / 测试

```bash
npm install            # 仅开发依赖：typescript / vite / vitest / playwright
npm run build          # tsc --noEmit 严格类型检查 + vite 生产构建 → dist/
npm run preview        # 本地静态预览 http://127.0.0.1:4391/
# 或直接双击 dist/index.html（file:// 下同样可离线游玩：IIFE 脚本 + 相对路径资源，音频自动降级为 HTMLAudio）
npm test               # vitest 单元测试
npm run qa:viewports   # Playwright 三视口验收（需先 npm run build），输出 qa/report.json 与 qa/screens/
npm run dev            # 开发热更新
```

- **QA 调试抽屉**：首页左下角 `QA` 按钮（跳关 / 强制任意变体 / 极值棋盘 / 广告模拟正常·中途关闭·失败·超时 / 去广告开关 / 时间穿越 +30min·+1天·+1周 / 冷却实时读数 / 五轨时序日志 / 帧耗）。
- **体验入口 Mode Lab**：首页卡片，一键体验 6/8 球加高、问号、幕布、冰封、藤蔓、限出、磁铁、幸运饼干、液态水球、15 管峰值与 14×8 极值盘面。
- 控制台调试句柄：`window.__cbs`（`qaState()` 返回布局/重叠/时序/对象池等实测数据）。

### 4.2 工程结构（与开发规格 §1.2 一一对应）

```text
src/core/          types · constants(全部规格常量单一真值) · boardState · solver · shuffleRules · levelGenerator · rng
src/core/postProcessors/   question · curtain · frozen · vine · limitOut · magnet · cookie（统一 IGamePostProcessor）
src/systems/       gameController · layoutEngine · noMoveSystem · difficultyAssist · behavioralFeedback · progressionSystem
                   leaderboardSystem · monetizationSystem · audioSystem · hapticSystem · saveStorage · clock
src/renderer/      boardRenderer(Canvas 2D, 双层玻璃管) · motion(缓动/分段运动学) · particles(对象池) · assets
src/ui/            app(首页/局内/HUD/输入状态机/广告与结算流) · modals(全部弹窗 + QA 抽屉) · dom · styles.css
public/assets/     img/(50 张原创美术) · audio/(14 SFX + 5 语音 + 1 BGM)
tools/             art_specs.txt(生图提示词) · vector_art.py(V2 矢量背景/试管/糖果球) · process_art.py(美术后处理) · gen_audio.mjs(音频合成) · qa_viewports.mjs
tests/             9 个 vitest 套件
```

### 4.3 原创资产生产链路（零第三方素材、零外链）

| 资产 | 生产方式 |
| :--- | :--- |
| 6 张主题背景 / 4 套试管缩略图 / 13 色糖果球（V2 矢量糖果风） | `tools/vector_art.py` 100% 程序化矢量绘制（4× 超采样）：上 65% 零噪点渐变 + 底部 35% 扁平剪影；细描边透明管；`center→rim` 渐变 + 底部亮月牙 + 双白锐利高光（无任何阴影贴图） |
| 局内试管 / 道具与顶栏图标 | Canvas 矢量路径实时绘制（背板 + 前景细描边双层）；撤回 / 洗牌 / 加管 / 重开 / 设置为内联 SVG 白色粗线图标 |
| 问号·冰封×2·磁铁·饼干覆盖层 / 木塞·蜡烛·藤蔓·幕布·宝箱·皇冠 / 其余 UI 图标 / 标题字标 | 本机内置生图工具（grok `image_gen`）按 `tools/art_specs.txt` 全新生成 → `tools/process_art.py` 抠绿规格化 |
| 14 条 SFX | `tools/gen_audio.mjs` 纯算法合成（模态玻璃/钟声分音 + 滤波噪声） |
| 140 s 舒缓钢琴循环 BGM | 程序化作曲 + 加性钢琴模型 + Schroeder 混响，尾音回卷实现无缝循环 |
| 5 阶夸奖语音 | 本机 TTS（macOS `say`）生成并经 ffmpeg 修剪/响度归一 |

字体：规格指定的 Nunito / Libre Franklin / Satisfy 未打包任何字体文件（避免外部资源），按 CSS 字体栈优先使用本机已安装版本，否则回退系统圆润无衬线体。

### 4.4 规格解读与裁决记录

详见 [SPEC_NOTES.md](./SPEC_NOTES.md)（ScoreMove 第 1 梯队判定、抬球高度与双行净空、变体穿插节律、37 套主题与 6 套底图映射等）。
