export type Lang = 'zh' | 'en';

const zh = {
  'brand': '粒子全息 · 手势艺术',
  'eyebrow': '手势粒子艺术',
  'greeting.default': '圣诞快乐',
  'from': '来自 {name}',
  'lede': '举起手，指挥五万颗光粒子：张开手掌引爆星尘，握拳聚成圣诞树，比心化作一颗心。',
  'cta.camera': '开启摄像头，开始体验',
  'cta.touch': '没有摄像头？用触屏 / 鼠标体验',
  'privacy.short': '画面只在你的设备上处理 · 不录制 · 不上传 · 无需登录',
  'privacy.more': '隐私说明',
  'customize': '定制祝福，分享给朋友',
  'theme': '主题',
  'theme.classic': '圣诞',
  'theme.aurora': '极光',
  'theme.sakura': '樱花',
  'theme.gold': '鎏金',
  'theme.ice': '冰雪',
  'lang.switch': 'EN',
  'sound.on': '音乐：开',
  'sound.off': '音乐：关',
  'camera.on': '关闭摄像头',
  'camera.off': '开启摄像头',
  'fullscreen': '全屏',
  'share': '分享',
  'help': '手势说明',
  'exit': '退出体验',

  'load.camera': '正在请求摄像头权限…',
  'load.cameraHint': '请在浏览器弹窗中点击"允许"',
  'load.model': '正在加载手势识别模型',
  'load.modelHint': '约 23 MB，只需下载一次，之后会被浏览器缓存',
  'load.ready': '准备就绪',
  'load.retry': '重试',
  'load.touch': '改用触屏 / 鼠标',
  'err.denied': '摄像头权限被拒绝。可以在浏览器地址栏的权限设置里重新允许，或先用触屏 / 鼠标体验。',
  'err.not-found': '没有找到可用的摄像头，已切换到触屏 / 鼠标模式。',
  'err.busy': '摄像头正被其他应用占用或已断开，请关闭其他应用后重试。',
  'err.insecure': '摄像头只能在 HTTPS 安全连接下使用。',
  'err.unsupported': '当前浏览器不支持摄像头访问，已切换到触屏 / 鼠标模式。',
  'err.unknown': '无法打开摄像头，已切换到触屏 / 鼠标模式。',
  'err.model': '手势模型加载失败（网络不稳定或已离线）。',
  'err.webgl': '你的浏览器或设备不支持 WebGL，无法显示粒子效果。请使用最新版 Chrome、Safari 或 Edge。',

  'status.show': '把手举到摄像头前',
  'status.hands': '已识别 {n} 只手',
  'status.pinch': '捏合缩放中',
  'status.twohand': '双手控制空间',
  'status.touch': '拖动旋转 · 双指缩放 · 双击引爆',
  'status.mouse': '拖动旋转 · 滚轮缩放 · 双击引爆',
  'status.paused': '摄像头已关闭',

  'shape.tree': '圣诞树',
  'shape.star': '星星',
  'shape.heart': '爱心',
  'shape.galaxy': '旋涡星系',
  'shape.saturn': '光环行星',
  'shape.exploded': '超新星',
  'action.explode': '引爆',
  'action.ascii': 'ASCII',

  'gesture.open_palm': '张开手掌',
  'gesture.closed_fist': '握拳',
  'gesture.thumb_up': '竖大拇指',
  'gesture.finger_heart': '比心',
  'gesture.victory': '比 V',
  'gesture.pinch': '捏合 · 缩放',
  'gesture.twohand': '双手 · 空间',
  'gesture.swipe.right': '挥手 →',
  'gesture.swipe.left': '← 挥手',

  'tut.title': '手势教程',
  'tut.step': '第 {i} / {n} 步',
  'tut.skip': '跳过',
  'tut.next': '下一步',
  'tut.done': '开始创作',
  'tut.hand.t': '举起一只手',
  'tut.hand.d': '离摄像头约一臂远，掌心朝向屏幕。',
  'tut.palm.t': '张开手掌 → 引爆',
  'tut.palm.d': '五指张开停留片刻，粒子会炸成星尘。',
  'tut.fist.t': '握拳 → 圣诞树',
  'tut.fist.d': '握紧拳头，星尘重新聚成圣诞树。',
  'tut.victory.t': '比 V → 星系',
  'tut.victory.d': '伸出食指和中指，变成旋涡星系。',
  'tut.pinch.t': '捏合 → 缩放',
  'tut.pinch.d': '拇指和食指先张开再慢慢开合，模型随之放大缩小。',
  'tut.more.t': '还有更多',
  'tut.more.d': '👍 星星 · 🫰 比心 · 👋 快速挥手切换形状 · 🙌 双手拉开扩展空间 · 慢慢移动手掌旋转。',
  'tut.ok': '✓ 识别成功',
  'tut.touch.t': '触屏 / 鼠标模式',
  'tut.touch.d': '拖动旋转 · 双指或滚轮缩放 · 双击引爆 · 底部按钮切换形状。随时可以点右上角的摄像头按钮开启手势。',

  'privacy.title': '隐私说明',
  'privacy.body': `<ul>
<li><b>摄像头画面只在你的浏览器里处理。</b>本地 AI 模型（Google MediaPipe）实时识别手部的 21 个关键点，只用这些坐标驱动粒子。</li>
<li><b>不录制、不保存、不上传</b>任何画面或手部数据。本站没有后端服务器，没有账号，不使用 Cookie、广告或统计追踪。</li>
<li><b>不使用麦克风。</b>背景音乐由浏览器实时合成。</li>
<li>点击"开始体验"后才会请求摄像头；关闭摄像头、退出体验或切到后台时，摄像头会立即释放（指示灯熄灭）。</li>
<li>模型和所有资源都从本站加载，不依赖第三方 CDN。</li>
<li>浏览器本地只记住两项设置：是否看过教程、声音开关。</li>
<li>网站托管在 Vercel，和所有网站一样，托管商会记录基础访问日志（如 IP、访问时间）。</li>
</ul>`,
  'close': '关闭',

  'share.title': '定制你的祝福',
  'share.msg': '祝福语',
  'share.msgPh': '圣诞快乐',
  'share.from': '署名（可选）',
  'share.fromPh': '你的名字',
  'share.copy': '复制链接',
  'share.native': '分享…',
  'share.copied': '链接已复制，发给朋友吧',
  'share.copyFail': '复制失败，请手动复制上面的链接',
  'share.text': '用手势指挥五万颗光粒子 ✨',
  'toast.cameraOff': '摄像头已关闭并释放',
  'toast.soundOn': '音乐已开启',
  'toast.soundOff': '已静音',
  'debug.on': '调试模式已开启',
} as const;

export type MsgKey = keyof typeof zh;

const en: Record<MsgKey, string> = {
  'brand': 'Particle Hologram · Gesture Art',
  'eyebrow': 'Gesture Particle Art',
  'greeting.default': 'Merry Christmas',
  'from': 'from {name}',
  'lede': 'Raise your hand and conduct 50,000 particles of light: open your palm to burst them into stardust, close a fist to gather a Christmas tree, make a finger heart to form a heart.',
  'cta.camera': 'Turn on camera & start',
  'cta.touch': 'No camera? Use touch / mouse',
  'privacy.short': 'Processed on your device · never recorded · never uploaded · no sign-up',
  'privacy.more': 'Privacy',
  'customize': 'Write a greeting & share',
  'theme': 'Theme',
  'theme.classic': 'Christmas',
  'theme.aurora': 'Aurora',
  'theme.sakura': 'Sakura',
  'theme.gold': 'Gilded',
  'theme.ice': 'Ice',
  'lang.switch': '中文',
  'sound.on': 'Music: on',
  'sound.off': 'Music: off',
  'camera.on': 'Turn camera off',
  'camera.off': 'Turn camera on',
  'fullscreen': 'Full screen',
  'share': 'Share',
  'help': 'Gesture guide',
  'exit': 'Exit',

  'load.camera': 'Requesting camera permission…',
  'load.cameraHint': 'Click "Allow" in the browser prompt',
  'load.model': 'Loading the hand-tracking model',
  'load.modelHint': 'About 23 MB, downloaded once and cached by your browser',
  'load.ready': 'Ready',
  'load.retry': 'Retry',
  'load.touch': 'Use touch / mouse instead',
  'err.denied': 'Camera permission was denied. You can re-allow it from the site settings in the address bar, or continue with touch / mouse.',
  'err.not-found': 'No camera found — switched to touch / mouse mode.',
  'err.busy': 'The camera is in use by another app or was disconnected. Close the other app and retry.',
  'err.insecure': 'The camera only works over a secure HTTPS connection.',
  'err.unsupported': 'This browser cannot access the camera — switched to touch / mouse mode.',
  'err.unknown': 'Could not open the camera — switched to touch / mouse mode.',
  'err.model': 'The hand-tracking model failed to load (unstable network or offline).',
  'err.webgl': 'Your browser or device does not support WebGL, which this experience needs. Please use a recent Chrome, Safari or Edge.',

  'status.show': 'Show your hand to the camera',
  'status.hands': '{n} hand(s) tracked',
  'status.pinch': 'Pinch scaling',
  'status.twohand': 'Two-hand space',
  'status.touch': 'Drag to rotate · pinch to zoom · double-tap to burst',
  'status.mouse': 'Drag to rotate · scroll to zoom · double-click to burst',
  'status.paused': 'Camera is off',

  'shape.tree': 'Christmas Tree',
  'shape.star': 'Star',
  'shape.heart': 'Heart',
  'shape.galaxy': 'Spiral Galaxy',
  'shape.saturn': 'Ringed Planet',
  'shape.exploded': 'Supernova',
  'action.explode': 'Burst',
  'action.ascii': 'ASCII',

  'gesture.open_palm': 'Open palm',
  'gesture.closed_fist': 'Fist',
  'gesture.thumb_up': 'Thumb up',
  'gesture.finger_heart': 'Finger heart',
  'gesture.victory': 'Victory',
  'gesture.pinch': 'Pinch · scale',
  'gesture.twohand': 'Two hands · space',
  'gesture.swipe.right': 'Swipe →',
  'gesture.swipe.left': '← Swipe',

  'tut.title': 'Gesture tutorial',
  'tut.step': 'Step {i} / {n}',
  'tut.skip': 'Skip',
  'tut.next': 'Next',
  'tut.done': 'Start creating',
  'tut.hand.t': 'Raise one hand',
  'tut.hand.d': 'About an arm’s length from the camera, palm facing the screen.',
  'tut.palm.t': 'Open palm → burst',
  'tut.palm.d': 'Spread all five fingers and hold — the particles explode into stardust.',
  'tut.fist.t': 'Fist → tree',
  'tut.fist.d': 'Close your hand — the stardust gathers back into a tree.',
  'tut.victory.t': 'Victory → galaxy',
  'tut.victory.d': 'Index and middle finger up to form a spiral galaxy.',
  'tut.pinch.t': 'Pinch → scale',
  'tut.pinch.d': 'Start with thumb and index apart, then open and close them slowly to scale.',
  'tut.more.t': 'There is more',
  'tut.more.d': '👍 star · 🫰 finger heart · 👋 quick swipe changes shape · 🙌 pull two hands apart to expand · move your palm slowly to rotate.',
  'tut.ok': '✓ Got it',
  'tut.touch.t': 'Touch / mouse mode',
  'tut.touch.d': 'Drag to rotate · pinch or scroll to zoom · double-tap to burst · buttons below change the shape. Tap the camera button (top right) anytime to use gestures.',

  'privacy.title': 'Privacy',
  'privacy.body': `<ul>
<li><b>Camera frames are processed only inside your browser.</b> An on-device model (Google MediaPipe) finds 21 hand landmarks; only those coordinates drive the particles.</li>
<li><b>Nothing is recorded, stored or uploaded</b> — no images, no hand data. There is no backend, no account, no cookies, ads or analytics.</li>
<li><b>No microphone.</b> The music is synthesised live by your browser.</li>
<li>The camera is requested only after you press start, and released immediately when you turn it off, exit, or switch away (the indicator light goes off).</li>
<li>The model and all assets are served from this site — no third-party CDN.</li>
<li>Your browser stores just two settings locally: whether you saw the tutorial, and sound on/off.</li>
<li>The site is hosted on Vercel, which (like any host) keeps basic access logs such as IP and time.</li>
</ul>`,
  'close': 'Close',

  'share.title': 'Make it yours',
  'share.msg': 'Greeting',
  'share.msgPh': 'Merry Christmas',
  'share.from': 'Signed (optional)',
  'share.fromPh': 'Your name',
  'share.copy': 'Copy link',
  'share.native': 'Share…',
  'share.copied': 'Link copied — send it to a friend',
  'share.copyFail': 'Copy failed — please copy the link above manually',
  'share.text': 'Conduct 50,000 particles of light with your hands ✨',
  'toast.cameraOff': 'Camera turned off and released',
  'toast.soundOn': 'Music on',
  'toast.soundOff': 'Muted',
  'debug.on': 'Debug mode on',
};

const DICTS: Record<Lang, Record<MsgKey, string>> = { zh, en };

let current: Lang = 'en';

export function detectLang(param: string | null): Lang {
  if (param === 'zh' || param === 'en') return param;
  const langs = navigator.languages?.length ? navigator.languages : [navigator.language];
  return langs.some((l) => /^zh\b/i.test(l ?? '')) ? 'zh' : 'en';
}

export function setLang(l: Lang) {
  current = l;
  document.documentElement.lang = l === 'zh' ? 'zh-CN' : 'en';
}

export function getLang(): Lang {
  return current;
}

export function t(key: MsgKey, vars: Record<string, string | number> = {}): string {
  const s = DICTS[current][key] ?? key;
  return s.replace(/\{(\w+)\}/g, (_, k) => String(vars[k] ?? ''));
}

/** translate a dynamic key if it exists, otherwise return the fallback */
export function tMaybe(key: string, fallback: string): string {
  return (DICTS[current] as Record<string, string>)[key] ?? fallback;
}
