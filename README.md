# Particle Hologram · 手势控制的交互粒子艺术

在摄像头前用手势控制 50 万个粒子：圣诞树、星星、爱心、螺旋星系、环形行星，以及爆炸、缩放、旋转和空间扩张。所有计算都在浏览器本地完成：没有后端，摄像头画面不离开本机，也不调用付费 API。

**在线体验：** https://gesture-particle-art.vercel.app

![landing](docs/landing.png)

| 手机落地页 | 真实照片 → 比 V → 星系 | 定制祝福 / 分享 |
|---|---|---|
| ![](docs/mobile.png) | ![](docs/camera-victory-galaxy.png) | ![](docs/share.png) |

## 启动

```bash
npm install
npm run dev          # http://127.0.0.1:5173  （predev 会自动准备 WASM 与模型）
  Shortcuts
  press r + enter to restart the server
  press u + enter to show server url
  press o + enter to open in browser
  press c + enter to clear console
  press q + enter to quit
```

- `npm run dev` 第一次启动时，`scripts/setup-assets.mjs` 会把 MediaPipe WASM 从 `node_modules` 复制到 `public/mediapipe/wasm`，并把 `gesture_recognizer.task` 下载到 `public/models/`（只下载一次）。之后完全离线运行。如果下载失败，运行时会回退到 Google 的官方模型 URL。
- 生产构建：`npm run build && npm run preview`
- 单元测试：`npm test`（Vitest，40 项）
- 端到端测试：`npm run test:e2e`（Playwright + 本机 Chrome，62 项，约 2 分钟；加 `-- --headed` 可以看着它跑）

### URL 参数

| 参数 | 作用 |
|---|---|
| `?debug` | 启动时打开调试面板（也可以随时按 `D`） |
| `?nocam` | 不请求摄像头，直接进入鼠标/按钮模式 |
| `?particles=300000` | 粒子上限（GPU 模拟：5k–100 万，默认 50 万，手机 15 万；CPU 回退：5k–60k，默认 50k） |
| `?sim=cpu` / `?sim=gpu` | 强制使用 CPU / GPU 粒子模拟（默认：支持浮点渲染目标时用 GPU） |
| `?tier=0..5` / `?adaptive=0` | 固定画质档位 / 关闭自适应 |
| `?worker=0` | 强制在主线程推理（用于对比测试） |
| `?swapHands=1` | 左右手标签反转（个别摄像头驱动需要） |

### 手势

| 手势 | 效果 | 识别方式 |
|---|---|---|
| ✋ Open Palm | 粒子从手掌位置向外爆炸（超新星） | 几何（五指伸展 + 拇指张开），MediaPipe canned 分类可加分 |
| ✊ Closed Fist | 重新聚合为圣诞树（自下而上波浪成型），空间扩张复位 | 几何 + canned |
| 👍 Thumb Up | 星星 | 几何（拇指伸展且朝上，其余四指在指根折叠）+ canned |
| 🫰 Finger Heart | 爱心 | **自定义**：拇指尖交叉压在食指中节上、食指弯曲、其余三指收起 |
| ✌️ Victory | 螺旋星系 | 几何（食指、中指伸展且分开）+ canned |
| 🤏 Pinch | 连续缩放（拇指与食指张合，类似手机双指缩放） | **自定义**：中指、无名指、小指收起，拇指与食指形成卡尺 |
| 👋 Swipe ← / → | 切换上一个/下一个形状 | **自定义时序**：320ms 窗口内水平位移 > 0.2 屏宽、速度 > 1.1 屏宽/秒、斜率 < 0.6 |
| 手移动 | 模型像地球仪一样随手的速度旋转（带惯性），手的高度控制俯仰 | 掌心速度 |
| 🙌 双手距离 | 两只张开的手拉远 → 粒子空间扩张，靠近 → 收缩 | 双手掌心距离的相对比例 |
| 任意手 | 局部力场：张开的手产生斥力，握拳或捏合产生引力，手的运动会带起"尾流" | 掌心位置和速度 |

### 无摄像头时

- 底部 dock：可直接切换形状、触发爆炸、切换 ASCII，或开启 **Sim hand**。
- **Sim hand**：鼠标驱动一只合成的手，经过完整的识别 → 状态机 → 粒子链路。数字键 `0–6` 切换姿态：`1` 拳、`2` 竖拇指、`3` 比心、`4` V、`5` 张掌、`6` 捏合、`0` 放松。
- 鼠标：拖拽旋转，滚轮缩放，悬停处产生斥力场。
- 键盘：`1–5` 切换形状，`←/→` 循环，`E` 爆炸，`A` ASCII，`B` Bloom，`S` 模拟手，`D` 调试，`H` 隐藏 UI。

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
| ParticleEngine | `src/particles/GpuParticleEngine.ts`, `ParticleEngine.ts` | 粒子物理：默认 GPU（浮点纹理上的片元着色器积分），不支持时回退到 CPU（Float32Array） |
| ShapeGenerator | `src/particles/ShapeGenerator.ts` | 形状注册表（树/星/心/星系/行星） |
| ShaderRenderer | `src/render/ShaderRenderer.ts`, `shaders.ts` | GLSL、Bloom、ASCII、雪花、资源释放 |
| DebugPanel | `src/ui/DebugPanel.ts` | FPS、物理耗时、检测频率/推理耗时、手势分数条、粒子数、画质档 |
| 其他 | `src/core/AdaptiveQuality.ts`, `src/ui/*`, `src/sim/*` | 自适应画质、HUD/预览、合成手 |

### 扩展

- **新增形状**：写一个 `ShapeDefinition`（`build(emit, count, rng)`），加入 `ShapeGenerator` 的默认列表，或调用 `shapes.register()`。挥手循环、dock 按钮和数字键会自动包含它。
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
- **自适应画质**：基于 p75 帧时间。先降分辨率，再降粒子数（1.5 秒降档，持续 6 秒良好才升档）。形状数据经过洗牌，任意前缀都是均匀采样，所以减少粒子只是缩短 drawRange。

## 测试结果（本机实测：MacBook Pro M1 Pro，Chrome，ANGLE Metal）

### 单元测试 `npm test`：40 / 40 通过

- **One Euro**：静态信号方差降到 20% 以下；1.5 单位/秒的斜坡跟随误差 < 0.06。
- **识别器**：
  - 6 种姿态分类正确。
  - 2 种手尺寸 × 2 种倾斜 × 左右手组合下结果不变。
  - 加 2% 抖动后，各手势正确率 ≥ 90%。
  - 放松手、指向手不会触发任何手势。
  - 捏合距离单调，并且全程不会被误判为比心。
- **真实 MediaPipe 数据回归**（`tests/fixtures/real-hands.json`，取自 MediaPipe 官方样例照片）：
  - victory → victory，thumbs_up → thumb_up。
  - pointing、双手放松不触发。
  - 分"纯几何"和"几何 + canned"两种情况各测一遍。
- **状态机**：
  - 按住时间不足不会触发；单帧误检不会触发；短暂掉分不会重复触发。
  - 五个手势连续执行时，按顺序各触发一次。
  - 捏合期间压制所有离散手势；双手模式优先于单手 Open Palm。
  - 一次挥手只触发一次，而且不会串成姿态手势。
  - 手丢失 200ms 时保持捏合，丢失 800ms 后干净释放。
  - 含 8% 丢帧和噪声的 Open Palm 只触发一次。
- **粒子**：
  - 5 个形状数据有限且完整，树顶有金色星。
  - 形变连续，每帧最大位移 ≤ 0.41，5 秒内收敛（平均误差 < 0.15）。
  - 形变到一半时形状处于部分成型。
  - 爆炸半径扩大 2 倍以上，之后能重新聚合成树。
  - 斥力场有效；dt 尖峰下数值稳定。
  - **50k 粒子物理在 Node 中约 6.8ms/帧，在浏览器中约 3.6ms/帧**。

### 端到端测试 `npm run test:e2e`：62 / 62 通过

- **无摄像头**：
  - 50,000 粒子稳定 60 FPS，dock 显示。
  - 鼠标拖拽能旋转，滚轮能缩放。
  - 4 个形状按钮各自完成形变，爆炸和 ASCII 正常。
  - 无浏览器错误。
- **模拟手经过完整链路**：
  - 竖拇指→星，比心→心，V→星系，拳→树，张掌→爆炸，拳→树。
  - 捏合缩放单调（1.0→2.6）；捏合闭合到底时不会误触发比心。
  - 双手拉开后 spread 达到 2.6。
  - 右挥手切到下一个形状（tree→star）；慢速移动会旋转模型。
  - **35% 丢帧 + 强抖动时只触发一次**。
  - 手消失 2 秒后场景保持不变，模式回到 idle。
- **性能**：
  - 固定最高档 50k 粒子：60 FPS，p75 16.7ms，物理 3.6ms。
  - 开启摄像头和 Worker 推理后，50k 粒子渲染仍保持 **60 FPS**，检测约 20–24 Hz（GPU delegate）。
- **真实 MediaPipe**（假摄像头播放 MediaPipe 官方样例照片）：
  - 测试图案画面：0 只手，无误触发。
  - victory 照片：1 只手，21 个关键点，→ **星系**。
  - thumbs_up 照片：→ **星星**。
  - 双手照片：检测到 2 只手，无误触发。
  - pointing 照片：无误触发。
  - 骨骼线与镜像视频对齐（见截图）。
  - `dispose()` 后摄像头 track 为 `ended`，`srcObject` 被清空，WebGL canvas 被移除。
  - 以上所有情况都没有浏览器错误。
- **主线程回退**（`?worker=0`）：识别正确。由于推理阻塞主线程，渲染降到约 26 FPS，自适应画质自动把粒子数降到 36,000。这也说明了 Worker 架构的必要性。
- **生产构建**（`vite build` + `vite preview`）：Worker 后端加载正常，victory 照片 → 星系，约 60 FPS，无错误。

截图和 `results.json` 输出在 `test-results/`。

## 尚未解决 / 已知限制

1. **没有用真人对着实体摄像头测试过。** 真实检测只用 MediaPipe 官方照片（通过 Chrome 假摄像头）验证过，覆盖 victory、thumbs up、双手和 pointing。Finger Heart、Pinch、Swipe、双手距离和旋转是用合成关键点走完整链路验证的。真人使用时，阈值可能需要微调；调试面板（`D`）会实时显示每个手势的置信度，方便调参。
2. **Finger Heart 依赖被遮挡的关键点**（拇指压在食指上）。MediaPipe 对交叉手指的精度较低，离摄像头太远时可能识别不稳。
3. **左右手标签**：代码遵循 MediaPipe 文档的说法（未镜像输入给出主体的真实左右手）。如果你的摄像头标签反了，用 `?swapHands=1`。所有手势本身都与左右手无关，标签只用于显示和身份匹配。
4. Thumb Up 的"朝上"判断依赖画面方向，倒置的手不算。没有实现 Thumb Down。
5. 粒子物理默认在 GPU 上运行（ping-pong 浮点纹理，`src/particles/GpuParticleEngine.ts`），M1 Pro 上 50 万和 100 万粒子都是 60 FPS。浏览器不支持 WebGL2 浮点渲染目标时回退到 CPU 引擎（上限 60k，50k 约 3.6ms/帧）。GPU 路径只在 M1 Pro + Chrome 上实测过；单元测试覆盖的是 CPU 引擎，GPU 着色器实现的是同一套方程。
6. **只在 macOS + Chrome（M1 Pro）上实测过。** 移动端、Safari 和 Firefox 未实测。Worker 内的 GPU 推理需要 OffscreenCanvas；不支持时会自动回退到主线程推理，此时帧率会下降，由自适应画质补偿。
7. 捏合被定义为"卡尺"姿态（其余三指收起），不是 OK 手势。这是为了和 Open Palm 区分开，需要用户按这个姿势做。
