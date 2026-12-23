# Moon Marbles · GPT 分支验收表

基于 88cea1b 的四份只读规格。功能映射与执行证据分别维护，交付以 [实测报告](ACCEPTANCE.md) 为准。

|门禁|需求范围|实现位置|检查路径|
|---|---|---|---|
|1|严格类型、静态离线|vite.config.ts、package.json|安装、类型检查、构建、断网直接打开单文件|
|2|主线、6/8、日历、七变体|src/levels.ts、src/core、src/run.ts|生成与求解回放、体验入口、通关续关|
|3|九节点手势、并发、撤销|src/main.ts、src/run.ts、src/render.ts|异管连点、切选、滑出、二指、重排门控|
|4|评分与剪枝、洗牌、连击、迁移、广告|src/core、src/systems.ts|tests/*.test.ts|
|5|满管、飞星、语音、触觉、死局|src/render.ts、src/effects.ts、src/audio.ts、src/main.ts|时钟、浏览器声音与截图|
|6|商店、日历、连签连胜、榜单、转盘、设置|src/growth.ts、src/meta.ts、src/skins.ts|状态单测和入口交互|
|7|三视口及极限管数|src/layout.ts、src/style.css|热区验算和 output/playwright 截图|
|8|七类激励入口、插屏、横幅、冷却、调试|src/systems.ts、src/main.ts|模拟回调与授权隔离、tests/activities.ts、tests/lab.ts|
|9|离线原创素材|src/art、src/audio、AUDIO.md|内置生成记录、合成脚本、运行时请求核对|
|10|运行时常量及冲突|src/contracts.ts、src/layout.ts、src/growth.ts、src/systems.ts|scripts/verify.ts、真值测试与差异说明|
