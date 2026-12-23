# Moon Marbles · 月兔的星光弹珠

[打开离线版文件](offline/Moon-Marbles.html) · [需求覆盖表](COVERAGE.md) · [核验摘要](output/checks/verified.json)

下载 HTML 到本地，用现代浏览器打开即可游玩。所有图像、语音、音乐和脚本都在这一个文件中，首次运行也能断网。点击绿色关卡按钮进入游戏，先点右边的单球，再点左边的试管。点击局内关卡标题可读玩法。存档保存在当前浏览器的 `moon-marbles`，换目录或换浏览器可能隔离本地文件存档。禁用存储时仅保留会话。

| 首页 | 15 管 | 加高 | 连击 |
| --- | --- | --- | --- |
| ![首页](output/playwright/375x812/01-home.jpg) | ![15 管](output/playwright/375x812/fifteen.jpg) | ![加高管](output/playwright/375x812/eight-high.jpg) | ![五阶连击](output/playwright/play/combo-5.jpg) |

## 十项共用验收

测试在 macOS 桌面 Chrome 159 的隔离上下文完成。构建物通过 `file:` 打开，浏览器设置为离线。下表区分纯逻辑、浏览器交互和受控的时间条件。

| 项目 | 已验证结果 | 复查 |
| --- | --- | --- |
| 1. 启动与构建 | 严格 TypeScript、Vite、单 HTML，断网首次直接启动和重载。交付文件和 dist 逐字节一致。 | [构建日志](output/checks/build.log) · [文件检查](output/checks/verified.json) |
| 2. 核心玩法 | 逐步回放 15,099 主线、15,090 个额外磁铁局、840 个日历编号和 2,596 个加高编号。检查 15,100 与百万级续关。另在浏览器实际点击 7 种变体和 6/8 球加高的关键一步、再撤回校验，饼干重载防重复发奖。 | [生成器检查](tests/levels.test.ts) · [回放日志](output/checks/logic.log) · [9 个浏览器场景](output/playwright/variants/results.json) |
| 3. 手势与并发 | 实际触控开局、拒绝空源、切选、取消、滑出、双触点、选管洗牌、异管连点。3 组共 6 球同时在途，组内发车间隔 45 ms。验证撤回不退道具、不退计时，加管上限和重开。 | [交互结果](output/playwright/play/results.json) · [测试步骤](tests/play.ts) |
| 4. 算法真值 | 61 项自动化检查通过，0 跳过。含竞争候选、同分裁决、490 个双色局面与无剪枝搜索对照、洗牌可导出、连击、迁移、广告保护、过午夜和异常存档。 | [求解和洗牌](tests/logic.test.ts) · [迁移与冷却](tests/systems.test.ts) · [全量结果](output/checks/logic.log) |
| 5. 视听触反馈 | 受控渲染时钟下落位 265 ms，星光 465 ms、木塞和蜡烛 625 ms。实时首关落位 1653.3 ms，计划接触 2013.3 ms，首个绘制帧 2016.7 ms。5 条语音的切换、落球升调、飞星、撤回再封口和死局三级提示通过。 | [画布压力与时序](output/checks/logic.log) · [音频分析](output/checks/audio.log) · [蜡烛](output/playwright/lab/candle.jpg) · [死局气泡](output/playwright/play/tip.jpg) · [解困弹窗](output/playwright/play/rescue.jpg) |
| 6. 外围系统 | 四类商店 16/20/37/3 款、浅色和纹样、日历皇冠与月度奖励、七日签到与补救、连胜宝箱及重开警告、磁铁、双榜各 49 个机器人、幸运转盘、设置重启保留。 | [活动记录](output/playwright/activities/results.json) · [成长规则](tests/growth.test.ts) · [皮肤与对比度](tests/skins.test.ts) · [纹样](output/playwright/360x640/mint-patterns.jpg) |
| 7. 三视口 | 每个尺寸 28 张截图，共 84 张。逐屏检查可见按钮相交、视口溢出、对话框尺寸、管体间距和触控宽度。允许滚动内容继续向下浏览。 | [测量明细](output/playwright/views.json) · [360×640](output/playwright/360x640) · [375×812](output/playwright/375x812) · [1024×768](output/playwright/1024x768) |
| 8. 商业化与 QA | 36 项活动及广告断言组、6 项调试抽屉场景。含七类激励入口、Banner 隔离、重开插屏、去广告、双重冷却和 8 秒超时。广告与购买均为本地模拟，无真实付费或投放。 | [调试抽屉](output/playwright/lab/results.json) · [广告实跑](output/playwright/activities/results.json) · [辅助赠管](output/playwright/lab/assist.jpg) |
| 9. 原创和离线 | 7 张内置生成原稿、56 张打包图像、6 段 MP3、15 个程序合成音效。验证原稿哈希、内联资源和运行时外部请求。未使用第三方游戏代码或素材。 | [原稿](artwork) · [提示词](src/art/prompts.json) · [提取和着色](scripts/atlas.ts) · [音频来源](AUDIO.md) · [资源检查](scripts/verify.ts) |
| 10. 规格参数 | 对照颜色与图案、模式和位标志、配置阈值、掩码、星级反馈、胜局幂等、机器人档位、奖励和版面参数。规格中不相容的示例与公式按下节处理。 | [参数检查](output/checks/verified.json) · [枚举](src/contracts.ts) · [时序与尺寸](tests/layout.test.ts) · [规则](src/systems.ts) |

### 测量与适配

下表单位为 CSS px。中间两列依次为球径和有效触控宽度。另对 2–18 管、4/6/8/9 容量与 1180×820 跑了布局单测。

| 视口 | 15 管 | 14 管 8 球 | 其他证据 |
| --- | --- | --- | --- |
| 360×640 | [28.97 / 42.30](output/playwright/360x640/fifteen.jpg) | [21.98 / 44.00](output/playwright/360x640/eight-high.jpg) | [五管](output/playwright/360x640/five.jpg) · [日历](output/playwright/360x640/daily.jpg) · [商店](output/playwright/360x640/shop.jpg) |
| 375×812 | [30.18 / 44.06](output/playwright/375x812/fifteen.jpg) | [28.21 / 44.00](output/playwright/375x812/eight-high.jpg) | [十四管](output/playwright/375x812/fourteen.jpg) · [设置](output/playwright/375x812/settings.jpg) · [结算](output/playwright/375x812/05-win.jpg) |
| 1024×768 | [40.97 / 59.82](output/playwright/1024x768/fifteen.jpg) | [24.63 / 44.00](output/playwright/1024x768/eight-high.jpg) | [主界面](output/playwright/1024x768/06-home-active.jpg) · [转盘](output/playwright/1024x768/wheel.jpg) · [周榜](output/playwright/1024x768/weekRank.jpg) |

### 规格取值和验证边界

- 开发规格 §3.1 中，T2 为 [3,1]，加入两颗 1 后容量满，颜色仍混合。容量公式返回 152，列举样例给 52。保留原始 scoreMove 的容量公式，实际搜索排序按样例仅给真正封口的纯色管完成加分。单测同时固定两者，并保留样例省略的合法候选。T0 → T1 的 152 分排第一。
- 版面采用设计 §2.5 的 1.24 倍管宽与 (1.04 × 容量 + 0.35) 倍管高。悬浮高度用 §5.1 的 0.968 WU。考虑浮动、半径、0.25 倍净空和飞行弧顶，行间距取更大值。小屏加高管压缩顶部 12 px、底部保留 58 px，球径会小于示例估算的 23.4 px，触控宽度仍达到 44 px。
- 普通关按开发规格 §3.2 的阶段与步数范围执行。前四关用独立广度优先搜索验证最优 1、7、10、10 步。501 关以后普通盘以色段下界和实际解上界夹定 24–42 步。设计文档中 31.8 和 33.0 的长线均值为平衡参考，未将启发式路径长度当作最优均值。主线每 5 关穿插加高，每 30 关保留三空福利。日历提供最近 840 个自然日，按日期确定种子。
- 夸奖总时长按反馈规格 §5.1 详细关键帧取 900 ms。后续球抬升与前球飞行重叠，先保证末球于 220 + 45 × (数量 − 1) ms 落位。触觉与粒子在同一动画帧触发。音效按计划接触时间去重。测量对象为浏览器调用与 Web Audio 数字输出，未测真机振动马达、扬声器延迟或硬件合成帧率。
- 第 9 关起提供转盘，每自然日一次免费、三次激励，关闭再开也不能反复领免费次数。连胜、签到和双榜取第 10 关，月历取第 15 关。每局五次免费撤回，初始加管、洗牌各两次。每个有效通关 10 金币，主线第 3 关起每四胜另给 100。动态辅助按同关两次有效重开、每次至少五步处理。蜡烛在第 9 关免费，提前可通过激励或 600 金币解锁。
- 首访、前两关、设置、双指与连点由浏览器直接操作。高阶与活动场景用隔离存档或可见 QA 入口定位，随后点击。冷却覆盖真实 1.5 秒模拟播放、真实 8 秒超时、沿用上一关时间戳，以及预置 30 秒和 61 秒前的记录。未向任何广告、支付或排行榜服务发起请求。

## 运行与复查

本次使用 Node 22.22.1。开发时执行 `npm install` 和 `npm run dev`。本地预览可执行 `npm run build` 后打开 `dist/index.html`，也可以 `npm run preview`。Playwright 脚本使用本机安装的 Chrome。以下为复查顺序，浏览器报告会更新截图和 JSON。

```sh
npm install
npm run typecheck
npm run build
npm run full > output/checks/logic.log
node scripts/audio-check.mjs > output/checks/audio.log
npm run e2e
npm run views
npm run variants
npm run lab
npm run activities
npx tsx scripts/verify.ts
```

右上角齿轮 → **Play lab · QA** 可输入关卡、切换七种变体和封口、模拟广告、重置榜单与断签、切换两种辅助策略。跳关会覆盖当前进度，建议在独立浏览器配置中验收。选择 **Seal chain** 后依次点相邻同色对，测试五阶语音。选择 **No moves** 或 **No solution** 后观察提示，连续尝试两次无效落点进入救援窗。

图像原稿来自本次内置生图，原始提示词逐项对应 artwork 下同名文件。脚本按图集裁切、压缩，以生成的蓝色弹珠光照纹理和规格色表着色。玻璃管由渲染器拆成前后景并做纵向分段伸缩。其余换肤沿用这些自制纹理的不同配色、光泽与装饰。构建直接使用成品图，无需重新生图。需要重建图集时可用本机已安装的 ImageMagick 与 `npx tsx scripts/atlas.ts`。音频仅重新制作时需要额外工具。
