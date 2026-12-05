# Particle Hologram · 手势粒子艺术

举起手，用手势指挥五万颗光粒子：张开手掌引爆星尘，握拳聚成圣诞树，比心化作一颗心。打开网址即可体验，不用安装、不用登录；摄像头画面只在你的浏览器里处理，不录制、不上传。

**在线体验：** https://gesture-particle-art.vercel.app

![landing](docs/landing.png)

| 手机落地页 | 真实照片 → 比 V → 星系 | 定制祝福 / 分享 |
|---|---|---|
| ![](docs/mobile.png) | ![](docs/camera-victory-galaxy.png) | ![](docs/share.png) |

## 功能

- **落地页**：电影感的粒子圣诞树背景，"开启摄像头"和"触屏/鼠标体验"两个入口，隐私提示，中英文自动切换（`?lang=zh|en`）。
- **沉浸式体验**：全屏按钮（iPhone 不支持网页全屏时自动隐藏）；4 秒无操作后控件淡出；摄像头开/关按钮；退出按钮。
- **首次使用的动态教程**：动画骨骼手演示每个手势，**真实识别到手势后自动进入下一步**；也可以跳过。看过后不再自动弹出，随时可以点"?"重看。
- **背景音乐**（默认关闭）：Web Audio 实时合成的环境音乐，切换形状时有铃声、爆炸时有音效。不使用任何音频文件，也不请求麦克风。
- **无摄像头/拒绝授权时**：自动进入触屏/鼠标模式——拖动旋转、双指或滚轮缩放、双击引爆、底部按钮切换形状和 ASCII 模式。
- **分享**：定制祝福语和署名 → 复制链接或调用系统分享（手机）。Open Graph / Twitter 卡片、1200×630 分享封面、favicon、PWA manifest。
- **URL 参数**：`?msg=祝福语`（最多 40 字）、`?from=署名`、`?theme=classic|aurora|sakura|gold|ice`、`?lang=zh|en`。参数只会以纯文本显示，不会被当作 HTML 执行。
- **隐藏的调试模式**：`?debug`、桌面按 `D`、手机连续点击标题 5 次。

### 手势

| 手势 | 效果 | 识别方式 |
|---|---|---|
| ✋ Open Palm | 粒子从手掌位置向外爆炸（超新星） | 几何（五指伸展 + 拇指张开），MediaPipe canned 分类可加分 |
| ✊ Closed Fist | 重新聚合为圣诞树（自下而上波浪成型），空间扩张复位 | 几何 + canned |
| 👍 Thumb Up | 星星 | 几何（拇指伸展且朝上，其余四指在指根折叠）+ canned |
| 🫰 Finger Heart | 爱心 | **自定义**：画面中拇指线段与食指线段交叉成 X（即使 MediaPipe 把被遮挡的手指估成伸直也成立），或指尖贴合且食指弯曲；其余三指收起。交叉的手势不会启动捏合 |
| ✌️ Victory | 螺旋星系 | 几何（食指、中指伸展且分开）+ canned |
| 🤏 Pinch | 连续缩放（拇指与食指张合，类似手机双指缩放） | **自定义**：中指、无名指、小指收起，拇指与食指形成卡尺；**必须从张开状态开始**，开始后可一直捏到贴合（从贴合开始的姿势是比心） |
| 👋 Swipe ← / → | 切换上一个/下一个形状 | **自定义时序**：320ms 窗口内水平位移 > 0.2 屏宽、速度 > 1.1 屏宽/秒、斜率 < 0.6 |
| 手移动 | 模型像地球仪一样随手的速度旋转（带惯性），手的高度控制俯仰 | 掌心速度 |
| 🙌 双手距离 | 两只张开的手拉远 → 粒子空间扩张，靠近 → 收缩 | 双手掌心距离的相对比例 |
| 任意手 | 局部力场：张开的手产生斥力，握拳或捏合产生引力，手的运动会带起"尾流" | 掌心位置和速度 |


## 隐私与安全

- 摄像头画面和手势识别**全部在浏览器本地完成**（MediaPipe WASM + 本地模型），只得到手部 21 个关键点坐标。没有后端、没有账号、没有 Cookie、没有统计/广告。
- 只在点击"开启摄像头"后才请求摄像头，`audio: false`，从不请求麦克风。关闭摄像头、退出体验、切到后台、关闭页面时都会立即停止所有 track（指示灯熄灭）。
- 模型、WASM 和所有静态资源都从本站同源加载，没有第三方 CDN。
- **MediaPipe 遥测被拦截**：`@mediapipe/tasks-vision` 1.3.0 内置一个使用统计上报（每 60 秒及关闭时向 `odml.pa.googleapis.com` POST 任务类型、系统、延迟等统计，不含图像），且没有公开的关闭选项。本项目在检测器所在的上下文里拦截所有跨域请求（`src/tracking/networkGuard.ts`），本地直接返回空响应；站点 CSP 的 `connect-src 'self'` 是第二道防线。测试中两种推理后端都没有任何外发请求。
- 安全头（`vercel.json`）：严格 CSP（不允许内联脚本，只允许 `wasm-unsafe-eval`）、`Permissions-Policy: camera=(self), microphone=()`、HSTS、`X-Content-Type-Options`、`Referrer-Policy`、`COOP`。`vite preview` 使用同一套头，本地就能发现 CSP 问题。
- 客户端没有任何 API Key 或凭据。本地只存两个设置：是否看过教程、声音开关。

## 本地开发

```bash
npm install
npm run dev            # http://127.0.0.1:5173
npm run build          # 生产构建 → dist/
npm run preview        # http://127.0.0.1:4173 （带生产安全头）
npm test               # 单元测试
npm run test:e2e       # 构建 + 生产预览 + Playwright 端到端测试
npm run make:social    # 重新生成分享封面和图标
```

需要 Node 20.19+。`predev` / `prebuild` 会运行 `scripts/setup-assets.mjs`：把 MediaPipe WASM 从 `node_modules` 复制到带版本号的 `public/mediapipe/<版本>/`（因此可以永久缓存），并校验仓库里模型文件 `public/models/gesture_recognizer.task` 的 SHA-256。

开发用 URL 参数：`?nocam`（隐藏摄像头功能）、`?particles=30000`、`?tier=0..5`、`?adaptive=0`、`?worker=0`（主线程推理）、`?hz=20`（检测频率上限）、`?swapHands=1`、`?tutorial`（强制显示教程）。

## 部署（GitHub + Vercel）

- 仓库：https://github.com/danliff/GestureCanvas
- 生产地址：https://gesture-particle-art.vercel.app
- Vercel 读取 `vercel.json`：`npm ci` → `npm run build` → 发布 `dist/`，并配置安全头与缓存（`/assets/*`、`/mediapipe/<版本>/*` 为一年 immutable，模型 7 天 + SWR）。
- 构建时 `VERCEL_PROJECT_PRODUCTION_URL` 会被写进 Open Graph 的绝对地址；绑定自定义域名后设置环境变量 `SITE_URL=https://你的域名` 并重新部署。
- 推送到 `main` 分支自动部署生产环境，其他分支和 PR 生成预览地址。

## 技术架构

```
Camera ──► HandTracker ──(ImageBitmap)──► detector.worker ──► MediaPipe GestureRecognizer (GPU)
           (rVFC 循环, 单帧在途背压)          21 关键点 + 左右手 + canned 分类
                │ TrackingFrame (镜像到显示空间, ~20–30 Hz)
                ▼
          HandSmoother          身份匹配, 每关键点 One Euro 滤波, 左右手标签 hysteresis,
                │               丢失 350ms 内 "coasting"
                ▼
        GestureRecognizer       旋转/尺度不变的几何特征 → 每个注册手势的置信度
                │               + 掌心速度/方向 + 挥手时序检测
                ▼
       GestureStateMachine      仲裁: 双手 > 捏合 > 挥手 > 离散姿态
                │               进入阈值 0.68 / 退出阈值 0.42, 持续 ≥ holdMs 且 ≥ 4 帧,
                │               冷却 450ms, 连续控制结束后锁定 380ms
                ▼
     InteractionController      事件 → 动作绑定表; 连续量只更新 *目标值*
                │
════════════════ 渲染循环 (requestAnimationFrame, 60 Hz+) ════════════════
                ▼
 InteractionController.update   按帧时间指数平滑 scale / spread / 旋转 / 力场
                ▼
         ParticleEngine         Float32Array 上的弹簧-阻尼积分 (current / target / velocity
                │               / acceleration / attraction / damping), 交错缓动形变, 噪声流场,
                │               手部力场 —— 位置永远是积分得到的, 不会瞬移
                ▼
         ShaderRenderer         1 个 BufferGeometry + ShaderMaterial (一次 draw call),
                                程序化雪花 (纯 GPU), (ASCII) → UnrealBloom → Output
```

| 模块 | 文件 | 职责 |
|---|---|---|
| HandTracker | `src/tracking/HandTracker.ts`, `DetectorBackend.ts`, `detector.worker.ts`, `mediapipeDetector.ts` | 摄像头、检测循环；Worker 后端（默认），失败时自动回退主线程 |
| （平滑） | `src/tracking/HandSmoother.ts`, `OneEuroFilter.ts` | 抖动抑制、手部身份、短暂丢失容错 |
| GestureRecognizer | `src/gesture/GestureRecognizer.ts`, `HandFeatures.ts`, `GestureDefinitions.ts` | 特征、手势打分、挥手 |
| GestureStateMachine | `src/gesture/GestureStateMachine.ts` | 置信度阈值、持续帧数、hysteresis、冲突仲裁 |
| InteractionController | `src/interaction/InteractionController.ts` | 手势与粒子的连接、30Hz→60Hz 解耦 |
| ParticleEngine | `src/particles/ParticleEngine.ts` | 粒子物理 |
| ShapeGenerator | `src/particles/ShapeGenerator.ts` | 形状注册表（树/星/心/星系/行星） |
| ShaderRenderer | `src/render/ShaderRenderer.ts`, `shaders.ts` | GLSL、Bloom、ASCII、雪花、资源释放 |
| DebugPanel | `src/ui/DebugPanel.ts` | FPS、物理耗时、检测频率/推理耗时、手势分数条、粒子数、画质档（默认隐藏） |
| 产品层 | `src/product/Shell.ts`, `Tutorial.ts`, `AmbientAudio.ts`, `i18n.ts`, `params.ts`, `themes.ts` | 落地页、授权/加载流程、教程、分享、音乐、主题、中英文 |
| 其他 | `src/core/AdaptiveQuality.ts`, `src/ui/*`, `src/sim/*` | 自适应画质、HUD/预览、合成手 |

### 扩展

- **新增形状**：写一个 `ShapeDefinition`（`build(emit, count, rng)`），加入 `ShapeGenerator` 的默认列表，或调用 `shapes.register()`。挥手循环、底部形状按钮和数字键会自动包含它。
- **新增手势**：写一个 `GestureDefinition`（`evaluate(features) → 0..1`），加进 `DEFAULT_GESTURES` 或调用 `recognizer.register()`；再用 `controller.bindings.set(id, action)` 绑定动作。状态机、调试面板和 HUD 进度环都不用改。

### 关键设计决策

- **检测和渲染完全解耦**：推理跑在 module Web Worker 里，按每帧 `ImageBitmap` 传输，同一时刻最多一帧在途。实测在同一台机器上，主线程推理时渲染只有约 26 FPS，Worker 推理时稳定在 60 FPS。
- **One Euro Filter**：静止时强平滑，快速移动时低延迟。手丢失超过 200ms 后重新出现时，滤波器重置，避免从旧位置插值过来。
- **离散手势**：几何特征（旋转、尺度、左右手无关）是主证据，MediaPipe 的 canned 分类只能加分，不能否决，所以 Finger Heart 这类 canned 模型不支持的手势也能正常识别。
- **防误触发**：
  - 需要同时满足阈值、持续时间和帧数。
  - 激活后靠 hysteresis 保持。
  - 新手势需要比当前手势高出 0.15 才能抢占。
  - 快速运动时姿态分数会打折。
  - 两只张开的手处于"即将进入双手模式"时，会压住单手 Open Palm。
- **形变无跳变**：每个粒子的刚度按"交错延迟 + easeInOutCubic"渐升，形变中段叠加涡旋噪声，速度有上限。单元测试断言每帧最大位移 ≤ 0.41 单位。
- **自适应画质**：基于 p75 帧时间降档（先降分辨率，再降粒子数）。升档要求帧率已达显示器上限且每帧 CPU 耗时 < 45%（60 Hz 屏幕上帧间隔永远 ≥ 16.7ms，只看帧间隔永远无法升档）；降过档的级别不会再次尝试，避免来回震荡。手机从 25k 粒子起步、平板 36k、桌面 50k。形状数据经过洗牌，任意前缀都是均匀采样，所以减少粒子只是缩短 drawRange。
- **检测频率**：手机最多 24 Hz、平板 26 Hz、桌面 30 Hz；推理慢的设备会自动拉长检测间隔，给渲染留出时间。手机摄像头分辨率降到 480×360（模型内部只用 ~224px）。


## 测试

见 [docs/TESTING.md](docs/TESTING.md)：自动化测试的覆盖范围，以及每次发布后必须在真机上人工验证的清单。

### 最近一次结果（2026-12-06）

| 测试 | 目标 | 结果 |
|---|---|---|
| `npm test`（单元） | 本机 | 45 / 45 通过（公开仓库里不含个人录制数据，其中 3 项会跳过） |
| `npm run test:e2e` | 本地生产构建（`vite preview` + 生产安全头） | 118 / 118 通过 |
| `npm run test:prod -- https://gesture-particle-art.vercel.app` | 线上生产环境 | 118 / 118 通过 |

测试环境：MacBook Pro M1 Pro，Chrome（ANGLE Metal）+ Playwright WebKit。线上实测：模型与 WASM 同源 200 加载，Worker + GPU 推理，假摄像头 victory → 星系，渲染 60 FPS，无跨域请求、无 CSP 违规、无浏览器错误。

**尚未完成：** 真实摄像头和真实手机（iPhone Safari、Android Chrome、iPad）上的手势交互还没有人工验证。请按 [docs/TESTING.md](docs/TESTING.md) 第 2 节的清单测试。

## 维护说明

- **升级 MediaPipe**：`npm i @mediapipe/tasks-vision@latest` → `npm run build`（WASM 会复制到新的版本目录，旧目录自动删除）→ `npm run test:e2e`。新版本可能改变遥测行为，`networkGuard` 和 CSP 会继续拦截；e2e 的"无 CSP 违规 / 无跨域请求"检查会发现新的外发请求。
- **更换模型**：替换 `public/models/gesture_recognizer.task`，同时更新 `scripts/setup-assets.mjs` 里的 SHA-256。
- **新增形状 / 手势 / 主题**：见上文"扩展"；主题在 `src/product/themes.ts`，文案在 `src/product/i18n.ts`（中英文两份）。
- **分享封面**：改了落地页样式后运行 `npm run make:social`。
- **手势调参**：线上加 `?debug` 看实时置信度；调试模式下按 `R` 录制 3 秒关键点 JSON（只在本地下载，不上传），放进 `tests/fixtures/` 写回归测试。
- **依赖安全**：定期 `npm audit` / `npm outdated`；运行时依赖只有 `three` 和 `@mediapipe/tasks-vision`。
