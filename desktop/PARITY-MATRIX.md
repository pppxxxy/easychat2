# 手机 ↔ 桌面 功能对齐矩阵

> 这份表是「有没有功能差距」的**可核对底稿**，不是宣传材料。
> 生成方式：先把手机端全部用户可达功能面列成清单（从 `App.js` 的 Tab.Screen 出发，
> 逐个 tab 追到每个能打开的 Modal / 子页），再把桌面端同样列一份，然后逐项对照，
> 差异逐条核实到文件级（不是靠命名猜）。
>
> 状态口径只有五种，**不允许出现「大概齐」**：
> - `已对齐` —— 桌面有等价功能面，且**判定/数据来自共享层**（不是重写一份）。
> - `平台差异` —— 桌面有等价功能面，但交互形态因平台不同（如相机→文件选择）。
> - `不适用` —— 依赖手机独有硬件/系统能力，桌面不存在等价物（写明是哪一项）。
> - `Agent 排除` —— 属 agent 能力，按本次任务范围排除。
> - `待补` —— 确有差距且可移植，尚未实现（必须写清卡在哪）。
>
> 维护规则：两边任何一侧新增功能面时，先改这张表再改代码；`待补` 项清零前，
> 不能声称「没有功能差距」。

## 0. 统计

| 区域 | 手机功能面 | 已对齐 | 平台差异 | 不适用 | Agent 排除 | 待补 |
|---|---|---|---|---|---|
| 全局 | 10 | 8 | 0 | 2 | 0 | 0 |
| 聊天 | 32 | 30 | 1 | 0 | 1 | 0 |
| 记忆 | 10 | 10 | 0 | 0 | 0 | 0 |
| 角色 | 22 | 20 | 2 | 0 | 0 | 0 |
| 扩展 | 42 | 35 | 2 | 2 | 3 | 0 |
| 设置 | 33 | 28 | 3 | 0 | 2 | 0 |
| **合计** | **149** | **131** | **8** | **4** | **6** | **0** |

> 手机上同一个弹层可能从多个入口进（免责声明、教程、预设、转写、本地模型、导入扩展），
> 上表按「入口 × 区域」各计一次，与手机端排查时看到的入口数一致。
>
> **2026-12-16 逐项复核补记**：按「入口 × 共享判定」重新走查了全部 149 个功能面，发现此前标为已对齐的若干行仍只在界面层有壳、判定或数据链路没有真正接到共享层（语音消息录制/发送、图片下载指令、日记自动运行、助手表情包注入、OCR/生图/向量字段、音乐打点与歌单删除、书籍 DOCX 导入与进度、动态点赞回复、屏幕注视对话线程、日程节假日、地图居民/归属、制卡字段与生图、主动消息前台触发、备份取消、教程合规、诊断性能探针等）。本轮已全部补齐并接入共享判定，下列各行以「2026-12-16 复核」标注改动范围；同时修复角色编辑保存按钮文案错误（误用「保存用户人设」）与 tab 拦截闭包过期两个真缺陷。
>
> **2026-12-19 补记**：桌面 Agent 增加角色卡工具（`list_characters / read_character / create_character / edit_character`，与手机同一契约：只增不减、改卡 = 复制后改副本、整库读改写带 revision 校验、写后通知界面刷新）。Windows 外壳新增 WebView2 + .NET Framework 4.8 轻量版（解包 283MB → 9.3MB、安装器 82MB → 4.9MB zip），与 Electron 版共用同一份渲染层与桥契约，同一套全量冒烟（含 Agent 真实调用 `edit_character`）两版均 `ok:true`；功能面计数不变。

## 1. 全局（10）

| 手机功能面 | 手机实现 | 桌面实现 | 状态 |
|---|---|---|---|
| 免责声明弹窗 | `onboarding/disclaimer.js` | `settings/DisclaimerDialog.jsx` | 已对齐 |
| 新手引导 | `OnboardingModal.js` | `settings/TutorialDialog.jsx` | 已对齐 |
| 应用内公告 / 更新说明 | `announcements/AnnouncementStartup.js` + `AnnouncementModal.js` | `settings/AnnouncementDialog.jsx`（启动静默拉取 + 关于卡只读缓存） | 已对齐（S36 补） |
| 崩溃兜底页 | `App.js:89-138` | `provider/DesktopApp.jsx` 启动错误态 | 已对齐 |
| 应用锁（生物识别） | `security/SecurityGate.js` + `biometrics.js` | 无 | 不适用：手机唯一解锁路径是指纹/面容（`expo-local-authentication`）；桌面无等价物，强行提供会锁死用户 |
| 单角色锁 PIN | `security/SecurityGate.js:375` + `PinModal.js` | `settings/RoleLockGate.jsx` + `CharacterLockCard.jsx` | 已对齐 |
| 安全状态未知拦截层 | `security/SecurityGate.js:314` | `RoleLockGate`（未知态阻挡 + 重试 + 显式继续） | 已对齐（S39 修正：原先 `isCharacterLocked().catch(()=>false)` 把「读不出来」静默当成「没上锁」；现改为状态感知，未知态要求显式确认） |
| 主动消息通知跳转桥 | `App.js:384` ProactiveMessageBridge | `electron/ipc/notify.js`（`notify:click` 回传）+ `DesktopApp` 导航 | 已对齐（S37 补；切角色→切会话→定位消息） |
| 悬浮窗 deep link 跳转 | `App.js:483-506` | 无 | 不适用：该链接的唯一生产者是手机悬浮球（点击回到 App 的屏幕注视页）；桌面悬浮窗是独立窗口、点一下直接截图评论，不需要回跳机制 |
| 角色编辑未保存离页确认 | `App.js:632-663` + `character/characterEditGuard.js` | `provider/DesktopApp.jsx`（`shouldConfirmTabLeave`） | 已对齐（S37 补；三动作齐全，保存失败不离开） |

## 2. 聊天（32）

| 手机功能面 | 手机实现 | 桌面实现 | 状态 |
|---|---|---|---|
| 角色 / 群聊切换器 | `chat/SwitcherModal.js` | `chat/SwitcherPanel.jsx` | 已对齐 |
| 「更多」菜单 | `chat/MoreMenuModal.js` + `moreMenuItems.js` | `chat/ChatMoreMenu.jsx` + `buildChatMoreMenuProps.js` | 已对齐（2026-12-16 复核补：聊天设置入口、卡片命令确认后直接发送、补充指令提示、助手表情包自动注入、图片下载指令管线、模型/切换器弹窗） |
| 消息长按操作 | `chat/MessageBubble.js:571-592` | `render/MessageActionsMenu.jsx` | 已对齐（2026-12-16 复核补：助手消息「生成配图」、语音气泡播放、引用点击跳回原消息） |
| 消息多选批量 | `ChatTopBar.js` + `ChatScreen.js:2606` | `chat/MessageSelectionBar.jsx` + `useMessageSelection.js` | 已对齐 |
| 分支分叉列表 | `chat/BranchForkRow.js` + `BranchSwitcher.js` | `chat/BranchForkRow.jsx` + `BranchSwitcher.jsx` | 已对齐 |
| 滚动定位器 | `chat/ScrollScrubber.js` | `chat/ScrollScrubber.jsx` | 已对齐 |
| 聊天内搜索条 | `chat/ChatSearchBar.js` | `chat/ChatSearchBar.jsx` | 已对齐 |
| 表情包面板 | `chat/StickerPanelModal.js` | `stickers/StickerPanel.jsx` | 已对齐 |
| 表情包命名 | `chat/StickerNamePromptModal.js` | `stickers/StickerNameDialog.jsx` | 已对齐 |
| 附件菜单 | `chat/AttachmentMenuModal.js` | `ChatComposer` 五个入口 + `attachments/CameraDialog.jsx` | 已对齐（S39 补拍照/拍视频：getUserMedia + canvas + MediaRecorder；与选文件走同一校验链路） |
| 全屏输入 | `chat/FullScreenInputModal.js` | `chat/FullScreenInput.jsx` | 已对齐 |
| 提及成员 | `chat/MentionPickerModal.js` | `group/MentionPicker.jsx` | 已对齐 |
| 选择文本 | `chat/SelectionTextModal.js` | 桌面正文**原生可选**（选中后右键走系统菜单复制）；另有 `MessageActionsMenu` 的「复制原文（Markdown）」 | 平台差异：手机的 SelectionTextModal 是为「触摸选不了文本」做的，桌面不需要；能力等价（可选中、可复制、可复制原文） |
| 记忆总结面板 | `chat/MemorySummarySheet.js` | `chat/MemorySummaryPanel.jsx` | 已对齐 |
| 本会话统计 | `chat/SessionStatsModal.js` | `chat/SessionStatsPanel.jsx` | 已对齐 |
| 导出对话 | `chat/ConversationExportModal.js` | `chat/ConversationExportPanel.jsx` + `shareCardImage.js` | 平台差异：系统分享 → 「另存为」写盘 |
| 从对话生成角色卡 | `chat/ConversationCardModal.js` | `chat/ConversationCardPanel.jsx` | 已对齐 |
| 聊天设置（压缩/占用） | `chat/ChatSettingsModal.js` + `CompactFocusModal.js` | `chat/ContextUsageBar.jsx` + `CompactFocusDialog.jsx` + `ChatSettingsPanel.jsx` | 已对齐（2026-12-16 复核补：`useAutoCompact` 真正接线、`/compact` 手动聚焦、独立设置面板） |
| 语音设置（播报/模式/转写入口） | `chat/VoiceSettingsModal.js` | `chat/VoiceSettingsPanel.jsx`（更多→语音设置）+ `useDesktopVoiceSend.js` + `VoiceBubble.jsx` | 已对齐（S37 补；2026-12-16 复核补：MediaRecorder 录音→转写→发送、语音气泡播放、回复语音合成） |
| 语音转写配置 | `TranscriptionPanel.js` | `settings/TranscriptionCard.jsx` | 已对齐（S36 补；入口在设置→全局配置） |
| 角色编辑（聊天内） | `CharacterEditForm.js` | `character/CharacterEditScreen.jsx` | 已对齐 |
| 群聊编辑（聊天内） | `GroupEditForm.js` | `group/GroupSettingsPanel.jsx` | 已对齐 |
| 开场白选择 | `GreetingPickerModal.js` | `chat/GreetingPicker.jsx` | 已对齐 |
| 公告（聊天菜单） | `onboarding/disclaimer.js` | `chat/ChatMoreMenu.jsx`（复用 DisclaimerDialog） | 已对齐（S38 补：手机在「更多 → 公告」里有入口，桌面此前只有设置→关于） |
| 模型切换 | `chat/ModelPanelModal.js` | `chat/ModelThinkingPanels.jsx`（ModelPanel） | 已对齐 |
| 思考设置 | `chat/ThinkingPanelModal.js` | `chat/ModelThinkingPanels.jsx`（ThinkingPanel） | 已对齐 |
| 运行中角色条 | `chat/RunningRunsBar.js` | `chat/RunningNoticeBar.jsx` | 已对齐 |
| 图片消息操作（保存/存表情/引用/删除） | `ChatScreen.js:2247-2274` | `MessageActionsMenu` + `chat/saveImageAs.js` | 已对齐（S38 补「另存为」：相册的桌面等价物是系统另存为对话框） |
| 本地模型中心（聊天入口） | `LocalModelPanel.js` | 无 | Agent 排除 |
| 工具执行确认 | `chat/toolApproval.js` | `agent/toolRegistry.js` + `AgentApprovalCard.jsx` | 已对齐（S40：桌面 Agent 逐次/本会话/拒绝三态审批，无处理器时 fail-closed） |
| ask_user 选择询问 | `chat/askUserPrompt.js` | `agent/tools/metaTools.js`（`ask_user_question`）+ `AgentQuestionCard.jsx` | 已对齐（S40：选项/多选/自定义/跳过，答案落盘） |
| 应用内公告启动弹窗（聊天侧复用） | `AnnouncementStartup.js` | `AnnouncementDialog` | 已对齐（S36 补） |

> 桌面形态说明（2026-12-07）：本会话统计 / 记忆总结 / 对话导出 / 语音设置 / 模型切换 / 思考切换
> 这六项在**宽窗口（≥1180px）下停靠为右侧信息栏的标签页**（`chat/DockedInfoPanel.jsx`），
> 窄窗口回落到原来的模态弹层。功能面与判定不变（面板本体是同一批组件，数据仍来自共享层），
> 只是不再要求「打开遮罩 → 看完 → 关掉」——桌面可以边看信息边对照聊天内容。

## 3. 记忆（10）

| 手机功能面 | 手机实现 | 桌面实现 | 状态 |
|---|---|---|---|
| 记忆列表与筛选 | `MemoryScreen.js` + `memoryBuckets.js` | `memory/MemoryListScreen.jsx` | 已对齐 |
| 多选批量删除 | `MemoryScreen.js:319-387` | `MemoryListScreen` 编辑态多选 | 已对齐 |
| 会话长按操作 | `MemoryScreen.js:262-283` | `MemoryListScreen`（重命名/置顶/克隆/删除） | 已对齐 |
| 全库搜索 | `SearchScreen.js` + `sessionMessages/search.js` | `memory/GlobalSearchPanel.jsx` | 已对齐 |
| 记忆体检 | `memory/MemoryCheckupModal.js` | `memory/MemoryCheckupPanel.jsx` | 已对齐 |
| 丢失会话恢复 | `SessionRecoveryModal.js` | `memory/OrphanRecoveryPanel.jsx` | 已对齐（2026-12-16 复核补：缺失会话预览、消息数/时间、发言人、推荐角色排序） |
| 屏幕对话管理 | `MemoryScreen.js:455-468` | `memory/ScreenWatchThreadsPanel.jsx` | 已对齐 |
| 记忆页 ⋯ 菜单 | `MemoryScreen.js:134-154` | `MemoryListScreen`（体检/教程/展开折叠全部 + 恢复/搜索） | 已对齐（S38 补「展开/折叠全部」；其余项本就平铺，入口更短） |
| 记忆教学 | `MemoryScreen.js:643` + `books/ChapterModal.js` | `settings/TutorialDialog.jsx`（记忆页「教程」） | 已对齐 |
| 记忆溯源 | `memory/MemoryProvenanceModal.js` | `memory/MemoryProvenancePanel.jsx` | 已对齐 |

## 4. 角色（22）

| 手机功能面 | 手机实现 | 桌面实现 | 状态 |
|---|---|---|---|
| 角色库 | `character/CharacterLibraryScreen.js` | `character/CharacterLibraryScreen.jsx` | 已对齐 |
| 新建角色 | `CharacterLibraryScreen.js:401` | 同左（+「导入/新建」） | 已对齐 |
| 创建群聊 | `character/GroupCreateModal.js` | `group/GroupCreatePanel.jsx` | 已对齐 |
| 多选批量删除 | `CharacterLibraryScreen.js:228` | `CharacterLibraryScreen.jsx`（多选态 + 共享判据） | 已对齐（S37 补；删光整库升级重确认） |
| 角色详情 | `character/CharacterDetailScreen.js` | `character/CharacterEditScreen.jsx` | 平台差异：手机是四段切换（人设/世界书/正则/预设），桌面是单页滚动分区 |
| 人设段 | `CharacterDetailScreen.js:783` | `CharacterEditScreen.jsx:432-540` | 已对齐 |
| 世界书段 / 条目编辑 | `CharacterDetailScreen.js:1198` + `CharacterEntryModals.js` | `CharacterEditScreen.jsx:129-248` | 已对齐 |
| 正则段 / 脚本编辑 | `CharacterDetailScreen.js:1232` + `CharacterEntryModals.js:89` | `CharacterEditScreen.jsx:250-356` | 已对齐 |
| 角色预设 | `CharacterDetailScreen.js:1268` + `PresetPanel.js` | `CharacterEditScreen.jsx:594-685` | 已对齐（2026-12-16 复核补：预设描述字段） |
| 全局预设 | `PresetPanel.js:359` | `settings/GlobalPresetCard.jsx` | 已对齐 |
| 导入角色卡（文件） | `useCardTransfer.js` | `backup/services.js` + `DesktopApp` | 平台差异：SAF → 原生文件对话框 |
| 剪贴板导入 | `useCardTransfer.js` | `character/CharacterShareDialog.jsx` | 已对齐（2026-12 修正：此前 preload 未暴露 clipboard.read，导入必然失败却标着「已对齐」） |
| 开场白导入选择 | `GreetingPickerModal.js` | `chat/GreetingPicker.jsx` | 已对齐 |
| 角色卡分享（二维码/分享码） | `character/CardShareModal.js` + `share/cardShare.js` | `character/CharacterShareDialog.jsx` + `CardSharePanel.jsx` | 已对齐 |
| 角色卡导出 | `character/cardExporter.js` | `backup/services.js`（exportCharacterCard） | 已对齐 |
| 转入制卡工坊 | `CharacterDetailScreen.js:608-637` | `CharacterEditScreen.jsx`（导入到制卡按钮 → `draftFromCharacter`） | 已对齐（S37 补；导航到扩展→制卡） |
| 角色覆盖设置（聊天/OCR/TTS/转写） | `CharacterOverridesSection.js` | `character/CharacterOverrideCard.jsx`（四项齐全） | 已对齐（S37 补；TTS provider/音色 + 转写配置） |
| 草稿恢复提示 | `CharacterDetailScreen.js:372-380` | `character/useDesktopCharacterDraft.js` | 已对齐（S37 补；800ms 防抖 + 读即取走） |
| 导入进度遮罩 | `CharacterEntryModals.js:37-50` | `character/ImportOverlay.jsx` | 已对齐（S37 补；读取/保存两阶段，大卡另带体积） |
| 角色卡教程 | `CharacterDetailScreen.js:928` | `settings/TutorialDialog.jsx` | 已对齐 |
| 语音显示模式 | `CharacterDetailScreen` | `CharacterEditScreen.jsx` + `character/voiceLabels.js` | 已对齐（2026-12-16 复核补：标签抽共享叶模块、保存按钮文案改为「保存」、tab 拦截保存回调改用最新闭包） |
| 原始卡只读资料 / AIGC 标识 | `CharacterDetailScreen` | `CharacterEditScreen.jsx` + `CharacterRawCard.jsx` + `CharacterLibraryScreen.jsx` | 已对齐（2026-12-16 复核补：原始卡资料卡、角色库 AIGC 徽标） |

## 5. 扩展（42）

| 手机功能面 | 手机实现 | 桌面实现 | 状态 |
|---|---|---|---|
| 扩展首页 | `extension/ExtensionHome.js` | `extension/ExtensionScreen.jsx` | 已对齐 |
| 制卡工坊（问答流） | `CardForgeScreen.js` | `extension/screens/CardForgeScreen.jsx` | 已对齐（2026-12-16 复核补：本地选图、合成提示词、AIGC 标记、头像/背景入库与清理） |
| 制卡编辑器（全字段） | `CardForgeEditor.js:557` | `ForgeAdvancedPanels.jsx` + 字段区 | 已对齐（2026-12-16 复核补：字段辅助、正则 markdownOnly/promptOnly、头像/背景字段） |
| 制卡预览 / 模拟对话 | `CardPreviewModal.js` | `forgeAssist.jsx:80-178` | 已对齐 |
| 制卡 AI 补写 | `CardForgeEditor.js:953-1014` | `forgeAssist.jsx:25-78` | 已对齐 |
| 制卡头像/背景 AI 生成 | `CardForgeEditor.js:1016-1060` | `extension/screens/useDesktopForgeImage.js` | 已对齐（S37 补；用已配生图服务重画单张） |
| 图像生成 | `ImageGenScreen.js` | `extension/screens/ImageGenScreen.jsx` | 已对齐（2026-12-16 复核补：baseUrl 可改、额外 JSON 校验保存、detect/probe、参考图 base64、多图另存） |
| 图像服务/模型选择 | `ImageGenScreen.js:718-761` | `ImageGenScreen.jsx`（内联选择） | 已对齐 |
| 图像服务设置（baseUrl/key/额外参数） | `imageGen/ProviderSettingsModal.js` | `ImageGenScreen.jsx`（内联表单） | 已对齐 |
| 图像生成教程 | `ImageGenScreen.js:588` | `settings/TutorialDialog.jsx` | 已对齐 |
| 动态 | `MomentsView.js` | `extension/screens/MomentsScreen.jsx` | 已对齐（2026-12-16 复核补：点赞列表更新、评论 runner 停止、任意评论可回复） |
| 动态教程 | `MomentsView.js:483` | `settings/TutorialDialog.jsx` | 已对齐 |
| 音乐库 | `music/MusicScreen.js` | `extension/screens/MusicScreen.jsx` | 已对齐（2026-12-16 复核补：打点触发/跳转/移除、autoRequest、删除清理、评论引用进聊天） |
| 音乐播放控制（进度/倍速/上下首/15秒/播放模式） | `MusicScreen.js:120`+ | `extension/screens/useDesktopMusicPlayer.js` | 已对齐（S37 补；判定全用共享 playerSettingsPure） |
| 音乐陪伴设置（切片/采样率/自动评论） | `MusicScreen.js:534` | `extension/screens/useDesktopMusicClips.js`（AudioContext 切片 + 打点触发） | 已对齐（S37 补；判定全用共享 audioClip/triggers） |
| 歌单命名 / 选择 | `ui/CollectionModals.js` | `MusicPlaylistPanel.jsx` | 已对齐（2026-12-16 复核补：删除按对象、歌曲开关按显式 id、命名提交返回结果） |
| 书籍库 | `books/BookScreen.js` | `extension/screens/BooksScreen.jsx` | 已对齐（2026-12-16 复核补：导入走共享抽文本/分章、标题搜索、删除连带清理、引文到聊天） |
| DOCX 导入 | `books/decodeText.js`（手机走原生/第三方库） | `electron/ipc/docx.js` + 共享 `books/docxText.js` | 已对齐（S37 补；主进程解 zip，存成 txt 复用阅读链路） |
| 阅读器（分章/进度） | `books/BookReaderView.js` | `extension/screens/BookReader.jsx` | 已对齐（2026-12-16 复核补：blockIndex/pageIndex 进度恢复、翻页模式进度落盘、Markdown 格式、章节摘录） |
| 阅读器字号增减 | `BookReaderView.js:616-619` | `BookReader.jsx`（A-/A+，共享 `books/readerFont.js`） | 已对齐（S36 补） |
| 阅读器翻页方式（点击/滑动/仿真翻书） | `BookReaderView` + `readerSettings.js` | `extension/screens/BookReader.jsx`（滚动/翻页双模式） | 平台差异：翻页能力已对齐（CSS 多列分页 + 左右点击/方向键），但手势形态按平台（触摸滑动 → 鼠标/键盘）；不提供仿真翻书动画 |
| 章节目录 | `BookChaptersModal.js` | `BookReader.jsx`（章节下拉） | 已对齐 |
| 陪读评论 | `BookCommentsModal.js` | `RoleCommentPanel.jsx`（kind=books，读当前章） | 已对齐（S38 修正；2026-12-16 复核补：书籍摘录、音乐切片/触发请求、共享提示词与媒体过滤、切片段设置） |
| 书架命名 / 选择 | `ui/CollectionModals.js` | `BookshelfPanel.jsx` | 已对齐 |
| 屏幕注视 | `screenWatch/ScreenWatchScreen.js` | `extension/screens/ScreenWatchScreen.jsx` | 已对齐（截本应用画面；2026-12-16 复核补：对话线程/草稿/重试/引用进聊天） |
| 悬浮窗控制 | `screenWatch/ScreenWatchScreen.js:442-478` | `electron/ipc/overlay.js` + `src/overlay/OverlayApp.jsx` | 已对齐（S39 补：置顶透明窗口 + `desktopCapturer` 整屏截图；原判「桌面无等价物」是错的） |
| 无障碍服务卡 | `screenWatch/AccessibilityCard.js` | 无 | 不适用：Android 无障碍服务 |
| 画面识别来源卡（主模型直看 / OCR 先转文字） | `screenWatch/FrameRecognitionCard.js` | `settings/ImageRecognitionCard.jsx`（`screenWatchSource` 选择器） | 已对齐（S38 补：共享 hook 一直支持两种来源，但桌面缺切换入口 → 永远走默认 main） |
| 悬浮球头像卡 | `screenWatch/AvatarCard.js` | `extension/screens/OverlayAvatarCard.jsx` + `OverlayApp` | 已对齐（S39 补：默认/跟随角色/自定义三档，同一份共享存储） |
| 主动消息 | `ProactivePanel.js:148` | `extension/screens/ProactiveScreen.jsx` + `proactive/useProactiveForeground.js` | 平台差异：桌面只在窗口开着时到点触发（无后台服务）。（2026-12-16 复核补：前台 runner 组装历史/记忆/人设/日程上下文、加权风格、按配置模型发送、写回会话与通知跳转） |
| 主动消息风格/时段编辑 | `proactive/ProactiveStyleEditor.js` | `ProactiveScreen.jsx`（风格权重表） | 已对齐（2026-12-16 复核补：复用共享 `proactiveStyleModel`、四风格权重、自定义提示词、生效百分比提示） |
| 主动消息权限区（通知/精确闹钟/电池/自启动） | `ProactivePanel.js:702-770` | 无 | 不适用：Android 系统权限 |
| 定时任务 | `extension/AgentTaskPanel.js` | 无 | Agent 排除（Headless JS + agent 指令） |
| 作息 | `extension/SchedulePanel.js` | `extension/screens/ScheduleScreen.jsx` | 已对齐（2026-12-16 复核补：节假日 addHoliday 草稿结果、区间事件 start 字段） |
| 插件管理（已装列表/卸载/市场/槽位） | `extension/WorkspacePluginsPanel.js` | 无 | Agent 排除（插件运行时：外部 JS + 原生界面注入） |
| 导入扩展（GitHub/npm/粘贴） | `extension/ExtensionImportSheet.js` | 无 | Agent 排除（同上） |
| 日记 | `DiaryPanel.js:34` | `extension/screens/DiaryScreen.jsx` + `useDesktopBackgroundTasks.js` | 已对齐（2026-12-16 复核补：启动/回前台自动运行新一天日记） |
| 世界地图（40×40 网格/房屋） | `MapPanel.js:47` | `extension/screens/MapScreen.jsx` | 已对齐（2026-12-16 复核补：归属无主选项、居民多选校验） |
| 真实地图视图（手写坐标/位置列表/对外分享） | `worldMap/RealMapView.js` | `extension/screens/RealMapScreen.jsx`（共享 `buildRealMapHtml`） | 已对齐（S37 补；2026-12-16 复核补：sandbox allow-scripts、activePlaceId 持久化、顶层分享开关、感知关闭提示） |
| 游戏中心 | `extension/GamesView.js` | `extension/screens/GamesScreen.jsx` | 已对齐 |
| 网页游戏详情 | `GamesView.js:84-124` | `GamesScreen.jsx`（iframe srcDoc + sandbox） | 已对齐（2026-12-16 复核：补 allow-same-origin 以支持 localStorage 高分） |
| 今日老婆/老公 | `games/DailyWifeView.js` | `extension/screens/DailyWifeScreen.jsx` | 已对齐（S36 补；2026-12-16 复核：头像经媒体协议解析） |

## 6. 设置（33）

| 手机功能面 | 手机实现 | 桌面实现 | 状态 |
|---|---|---|---|
| 设置搜索 | `settings/searchIndex.js` + `SettingsScreen.js:1624` | `settings/desktopSearchIndex.js` + 搜索框 | 已对齐（S36 补；分区做了映射） |
| API 配置 | `settings/sections/ApiSection.js` | `settings/ApiCard.jsx` | 已对齐（2026-12-16 复核补：自定义参数开关、任意 thinkingField、thinkingFormat、上下文/输出上限） |
| 厂商预设选择 | `SettingsScreen.js:2007` | `ApiCard.jsx`（供应商预设） | 已对齐 |
| 模型能力编辑 | `SettingsScreen.js:2096-2334` | `ApiCard.jsx`（逐模型能力位） | 已对齐 |
| 生成参数 | `settings/SamplingCard.js` | `settings/SamplingCard.jsx` | 已对齐 |
| 用户人设 | `settings/sections/PersonaSection.js` | `settings/PersonaCard.jsx` | 已对齐 |
| 外观（主题/字号） | `settings/sections/AppearanceSection.js` | `settings/AppearanceCard.jsx` | 已对齐 |
| 自定义配色 | `settings/CustomThemeModal.js` | `settings/CustomThemeCard.jsx` | 已对齐（S36 补，含实时预览） |
| 对话体验 | `settings/sections/ExperienceSection.js` | `settings/ChatOptionsCard.jsx` + `ImageDownloadSourcesEditor.jsx` | 已对齐（2026-12-16 复核补：图片下载提示与下载源编辑） |
| 自动配图 + 表情包 | `settings/sections/ExtensionsSection.js` | `settings/InlineImageCard.jsx` + `StickerPanel.jsx` | 已对齐（2026-12-16 复核补：detect/test 按钮、enhanceConfigId 选择、表情编辑排序/删除） |
| 图片识别（OCR） | `ExtensionsSection.js` | `settings/ImageRecognitionCard.jsx` | 已对齐（2026-12-16 复核补：修正 descriptionPrompt 字段，补 maxOutputTokens/timeout/并发/附带原图） |
| 联网搜索插件 | `PluginPanel.js` | `extension/screens/PluginScreen.jsx` | 已对齐 |
| 语音播报 | `TtsPanel.js` | `settings/TtsCard.jsx` | 已对齐（S36 补；云端引擎播放器也补齐） |
| 语音转文字 | `TranscriptionPanel.js` | `settings/TranscriptionCard.jsx` | 已对齐（S36 补） |
| 向量记忆（含记忆总结设置） | `settings/sections/VectorSection.js` | `settings/MemorySettingsCard.jsx:69-372` | 已对齐（2026-12-16 复核补：总结配置 configId 选择、向量 apiKey 密钥输入） |
| 记忆溯源 / 冲突处置 | `memory/MemoryProvenanceModal.js` | `memory/MemoryProvenancePanel.jsx` + `MemoryConflictPanel.jsx` | 已对齐 |
| 隐私与安全（单角色锁） | `settings/sections/SecuritySection.js` | `settings/CharacterLockCard.jsx` | 已对齐（2026-12-16 复核补：查看/移除锁定提示） |
| 批量上锁选人 | `settings/sections/BulkLockPickerModal.js` | `settings/CharacterLockCard.jsx`（多选态 + `setCharacterLocks`） | 已对齐（S37 补；手机两步弹层，桌面密码在卡内所以合并为「勾选→应用」） |
| 设置/验证密码 | `security/PinModal.js` | `CharacterLockCard.jsx`（内置 PIN 设置） | 已对齐 |
| 自动备份 | `settings/sections/AutoBackupSection.js` | `settings/AutoBackupCard.jsx` | 平台差异：目标固定为应用私有目录（无长期目录句柄）。（2026-12-16 复核补：自定义间隔天数） |
| 界面语言 | `SettingsScreen.js:1897-1933` | `settings/AppearanceCard.jsx` | 已对齐 |
| 关于 | `settings/sections/AboutSection.js` | `SettingsScreen.jsx` AboutCard | 已对齐（2026-12-16 复核补：GitHub 与检查更新外部打开） |
| 更新说明 | `announcements/AnnouncementModal.js` | `settings/AnnouncementDialog.jsx` | 已对齐（S36 补） |
| 教程 | `TutorialModal.js` + `books/ChapterModal.js` | `settings/TutorialDialog.jsx` | 已对齐（2026-12-16 复核补：初始章节定位、免责声明/警告/链接确认、截图资源、完整结尾） |
| 免责声明 | `onboarding/disclaimer.js` | `settings/DisclaimerDialog.jsx` | 已对齐 |
| 诊断日志 | `DiagnosticsModal.js` | `settings/DiagnosticsCard.jsx` | 已对齐（2026-12-16 复核补：性能探针开关与样本数/最差耗时/刷新/清空） |
| 备份与恢复 | `BackupPanel.js` | `backup/BackupPanel.jsx` | 已对齐（2026-12-16 复核补：导出可取消；导入后刷新外观） |
| 全局预设 | `PresetPanel.js` | `settings/GlobalPresetCard.jsx` | 已对齐 |
| 位置（手写坐标 + 分享/感知开关） | `worldMap/RealMapView.js` + `storage/location.js` | `settings/LocationCard.jsx` | 已对齐 |
| 工作区（文件/终端/GitHub/历史） | `workspace/screen/WorkspaceScreen.js` | `agent/AgentScreen.jsx` + 主进程 agent host（`electron/agent/*`） | 平台差异（S40：桌面用独立 DSH 风格 Agent 页提供文件/搜索/shell/Python/技能/MCP/子代理/审批；GitHub 走 shell/git 与 MCP，没有独立文件历史回滚面板） |
| GitHub 连接 | `settings/sections/GithubSection.js` | 无 | Agent 排除 |
| MCP 服务器 / 内置 MCP Server | `settings/sections/McpServersSection.js` + `McpServerCard.js` | `electron/agent/mcpClient.js` + Agent 设置面板 | 平台差异（S40：桌面作为 MCP 客户端连接 stdio servers 并把工具注入 Agent；手机的自带 MCP Server 供外部连接未移植） |
| 本地模型中心 | `LocalModelPanel.js` | 无 | Agent 排除 |

## 7. 待补项：0

**矩阵内已无「待补」。** 手机端 149 个用户可达功能面全部落到下面四种状态之一（2026-12-18 复核补记：S40 为桌面补齐 DSH 风格 Agent，原 10 项 Agent 排除中 4 项移出：工具确认/ask_user 已对齐，工作区/MCP 以平台差异落地；剩余 6 项见下）：

- **已对齐 131**：桌面有等价功能面，且判定/数据来自共享层（不是重写一份）。
- **平台差异 8**：桌面有等价功能面，交互形态因平台不同（如相机→文件选择、系统分享→另存为；S40 起含桌面独立 Agent 工作区与 MCP 客户端形态）。
- **不适用 4**：依赖手机独有硬件/系统能力（生物识别、悬浮窗、无障碍、系统权限）。
- **Agent 排除 6**：按本次任务范围排除（定时任务引擎、插件运行时、导入扩展、GitHub 连接、本地模型 ×2）。

### 明确不做的（已在表中标为不适用 / Agent 排除，不属待补）

- 阅读器翻页手势（RN 文本测量专属，桌面是滚动阅读）
- 屏幕注视的悬浮窗 / 无障碍 / 悬浮球（Android 系统能力）
- 主动消息的系统权限区（通知/精确闹钟/电池优化/自启动）
- 应用锁（生物识别是手机唯一解锁路径，桌面提供了会锁死用户）
- 定时任务 / 插件运行时 / 工作区 / MCP / 本地模型（Agent 能力，按范围排除）
