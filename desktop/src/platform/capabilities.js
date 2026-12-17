// 桌面能力位（design.md「首版能力降级」）：能力判定的**唯一来源**。
//
// 界面只读这里，不散落 process.platform 判断；共享层通过既有能力探测（Platform.OS、
// typeof 模块函数、设置页开关）自然关闭 Android 专属路径。
export const CAPABILITIES = Object.freeze({
  desktop: true,
  // 录音：桌面用 Chromium MediaRecorder（webm/opus）+ getUserMedia，由
  // chat/useDesktopVoiceSend 实现与手机同口径的「录音 → 转写 → 语音消息」链路
  // （Electron 主进程已放行 media 权限；media 协议支持 webm/opus 播放）。
  voiceRecording: true,
  // 语音播报用 Web Speech API（Chromium 自带）；云 TTS 走 HTMLAudioElement。
  voicePlayback: true,
  // 语音转写（ASR）：共享层 src/transcription.js 是**纯 HTTP**（POST /v1/audio/transcriptions），
  // 不依赖任何原生能力。桌面的唯一障碍是渲染层 fetch 装不下 RN 形态的文件项，
  // 已由 platform/fetch.js + 主进程 multipart 通道解决（含目录白名单）。
  voiceTranscription: true,
  localModels: false,
  // 桌面 Agent 宿主（S40）：工作区文件、shell、Python、MCP 由主进程宿主 + 渲染层
  // DSH 风格 harness 提供；这里的旧能力位同步为 true。
  workspaceTools: true,
  shellCommands: true,
  pythonExecution: true,
  github: false,
  mcp: true,
  // 看屏幕：截**本应用**画面 → 视觉模型评论，走 webContents.capturePage（零权限）。
  // 跨应用截屏与悬浮窗（手机 MediaProjection + SYSTEM_ALERT_WINDOW）仍不可移植，
  // 但那是「看屏幕」的一个子能力（见 unsupportedReasons.screenOverlay），不是全部。
  screenWatch: true,
  // 悬浮窗：在其他应用之上绘制自己的界面 + 跨应用截屏。S39 起**可用**：
  //   · 置顶自绘界面 = BrowserWindow({ alwaysOnTop, transparent, frame:false })；
  //   · 跨应用截屏   = desktopCapturer.getSources({ types:['screen'] })。
  // 早先记成 false 的理由（「无法在别的应用之上渲染自己的 UI」）是错的。
  screenOverlay: true,
  proactiveMessages: false,
  scheduledTasks: false,
  appLock: false,
  vectorMemory: false,
  imageGeneration: false,
  plugins: false,
  moments: false,
  diary: false,
  worldMap: false,
  books: false,
  music: false,
});

export function isCapabilityAvailable(name) {
  return CAPABILITIES[name] === true;
}
