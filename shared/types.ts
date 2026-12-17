/**
 * 共享类型定义 —— pi session JSONL 的解析结果 & 前后端 API 契约。
 *
 * 这些类型对齐 pi 的 session 文件格式（见 pi 文档 docs/session-format.md）：
 * - 文件是 JSONL，每行一个条目（entry），首行是 session 头。
 * - 条目通过 id / parentId 构成一棵树（支持分支回退，非当前分支会被淡化）。
 */

// ---------------------------------------------------------------------------
// 计费 / token 用量
// ---------------------------------------------------------------------------

/** 单次 LLM 调用的 token 用量与成本 */
export interface Usage {
  input: number
  output: number
  cacheRead: number
  cacheWrite: number
  /** 思考（reasoning）token，只有部分 provider 会上报 */
  reasoning?: number
  totalTokens: number
  cost: {
    input: number
    output: number
    cacheRead: number
    cacheWrite: number
    total: number
  }
}

// ---------------------------------------------------------------------------
// 消息内容块
// ---------------------------------------------------------------------------

export interface TextContent {
  type: 'text'
  text: string
}

export interface ImageContent {
  type: 'image'
  data: string
  mimeType: string
}

/** 模型的思考（思维链）内容，展示为可折叠块 */
export interface ThinkingContent {
  type: 'thinking'
  thinking: string
}

/** 一次工具调用的入参 */
export interface ToolCallContent {
  type: 'toolCall'
  id: string
  name: string
  arguments: Record<string, unknown>
}

export type ContentBlock = TextContent | ImageContent | ThinkingContent | ToolCallContent

// ---------------------------------------------------------------------------
// 消息角色
// ---------------------------------------------------------------------------

export interface UserMessage {
  role: 'user'
  content: string | (TextContent | ImageContent)[]
  timestamp: number
}

export interface AssistantMessage {
  role: 'assistant'
  content: ContentBlock[]
  api?: string
  provider?: string
  model?: string
  usage?: Usage
  stopReason?: 'stop' | 'length' | 'toolUse' | 'error' | 'aborted'
  errorMessage?: string
  timestamp: number
}

export interface ToolResultMessage {
  role: 'toolResult'
  toolCallId: string
  toolName: string
  content: (TextContent | ImageContent)[]
  details?: unknown
  usage?: Usage
  isError: boolean
  timestamp: number
}

/** bash 执行消息（! 前缀命令） */
export interface BashExecutionMessage {
  role: 'bashExecution'
  command: string
  output: string
  exitCode?: number
  cancelled: boolean
  truncated: boolean
  timestamp: number
}

/** 扩展注入的消息 */
export interface CustomMessage {
  role: 'custom'
  customType: string
  content: string | (TextContent | ImageContent)[]
  display: boolean
  details?: unknown
  timestamp: number
}

export type AgentMessage =
  | UserMessage
  | AssistantMessage
  | ToolResultMessage
  | BashExecutionMessage
  | CustomMessage

// ---------------------------------------------------------------------------
// 条目（entry）
// ---------------------------------------------------------------------------

/** 首行 session 头 */
export interface SessionHeader {
  type: 'session'
  version: number
  id: string
  timestamp: string
  cwd?: string
  parentSession?: string
}

/** 所有条目共有的字段 */
export interface EntryBase {
  type: string
  id: string
  parentId: string | null
  timestamp: string
}

export interface MessageEntry extends EntryBase {
  type: 'message'
  message: AgentMessage
}

export interface ModelChangeEntry extends EntryBase {
  type: 'model_change'
  provider: string
  modelId: string
}

export interface ThinkingLevelChangeEntry extends EntryBase {
  type: 'thinking_level_change'
  thinkingLevel: string
}

export interface CompactionEntry extends EntryBase {
  type: 'compaction'
  summary: string
  tokensBefore: number
  firstKeptEntryId?: string
}

export interface BranchSummaryEntry extends EntryBase {
  type: 'branch_summary'
  summary: string
  fromId: string
}

export interface CustomEntry extends EntryBase {
  type: 'custom'
  customType: string
  data?: unknown
}

export interface CustomMessageEntry extends EntryBase {
  type: 'custom_message'
  customType: string
  content: string | (TextContent | ImageContent)[]
  display: boolean
  details?: unknown
}

export interface LabelEntry extends EntryBase {
  type: 'label'
  targetId: string
  label?: string
}

export interface SessionInfoEntry extends EntryBase {
  type: 'session_info'
  name: string
}

export type SessionEntry =
  | MessageEntry
  | ModelChangeEntry
  | ThinkingLevelChangeEntry
  | CompactionEntry
  | BranchSummaryEntry
  | CustomEntry
  | CustomMessageEntry
  | LabelEntry
  | SessionInfoEntry

// ---------------------------------------------------------------------------
// API 契约
// ---------------------------------------------------------------------------

/** 侧栏列表里的单条会话摘要 */
export interface SessionSummary {
  /** 会话 jsonl 文件的绝对路径（作为详情接口的入参） */
  file: string
  id: string
  /** 展示名：优先 /name 设置，否则取首条用户消息 */
  name: string
  startedAt: string
  messageCount: number
  toolCalls: number
  totalTokens: number
  totalCost: number
  models: string[]
  durationMs: number
}

/** 按项目工作目录分组 */
export interface ProjectGroup {
  cwd: string
  sessions: SessionSummary[]
}

/** 会话统计汇总 */
export interface SessionStats {
  messageCount: number
  assistantTurns: number
  toolCalls: number
  thinkingChars: number
  input: number
  output: number
  cacheRead: number
  cacheWrite: number
  reasoning: number
  totalTokens: number
  totalCost: number
  durationMs: number
  models: string[]
}

/** 单个会话的完整轨迹详情 */
export interface SessionDetail {
  header: SessionHeader
  entries: SessionEntry[]
  /** 当前分支（从叶子回溯到根）上的条目 id，前端据此淡化非当前分支 */
  activePathIds: string[]
  stats: SessionStats
}

// ---------------------------------------------------------------------------
// opencode 轨迹（Trajectory）视图
//
// 数据源是 ~/.local/share/opencode/opencode.db，映射方式对齐 DeepSeek Harness
// 的 Trajectory：按轮次组织的记录表 + 时间线概览 + 选中记录检查器。
// 侧栏列表复用 ProjectGroup / SessionSummary（SessionSummary.file 存 opencode 会话 id）。
// ---------------------------------------------------------------------------

/** 轨迹记录种类 */
export type TrajectoryKind =
  | 'user'
  | 'assistant'
  | 'reasoning'
  | 'text'
  | 'tool'
  | 'system'
  | 'context'
  | 'compaction'

/** 单次助手请求的 token 用量与成本 */
export interface TrajectoryUsage {
  input: number
  output: number
  reasoning: number
  cacheRead: number
  cacheWrite: number
  cost: number
}

/** 工具调用的结构化事实 */
export interface TrajectoryTool {
  callId: string
  name: string
  status: string
  error: boolean
  /** 是否为可折叠的子调用容器 */
  hasSubCalls?: boolean
}

/** 对话中的子 Agent / subtool 会话入口 */
export interface TrajectorySubCall {
  sessionId: string
  title: string
  directory: string
}

/** 轨迹记录表里的一行（也是检查器的数据源） */
export interface TrajectoryRecord {
  /** 1-based 行号（#N），与数组下标无关，便于搜索后仍稳定 */
  index: number
  kind: TrajectoryKind
  /** 第几个用户消息开启第几轮；轮次之前的记录为 0 */
  turn: number
  /** 轮次内的助手步骤序号（每次 assistant 消息 +1） */
  step: number
  recordId: string
  /** epoch ms；缺计时信息时为 null */
  startedAt: number | null
  endedAt: number | null
  durationMs: number | null
  /** 助手：首 token 延迟 = firstToken - created */
  ttftMs: number | null
  /** 助手：解码耗时 = completed - firstToken */
  decodeMs: number | null
  agent?: string
  model?: string
  provider?: string
  finish?: string
  usage?: TrajectoryUsage
  /** 表单行摘要（单行） */
  preview: string
  /** 检查器里的完整内容 */
  inputDetail?: string
  outputDetail?: string
  thinkingDetail?: string
  tool?: TrajectoryTool
  /** 此工具调用启动的子 Agent 会话（当前数据源能关联时提供） */
  subCalls?: TrajectorySubCall[]
}

/** 轨迹视图的汇总统计 */
export interface TrajectoryStats {
  turns: number
  records: number
  tools: number
  input: number
  output: number
  reasoning: number
  cacheRead: number
  cacheWrite: number
  cost: number
  durationMs: number
  models: string[]
}

/** 关联的子 Agent 会话；可从父会话直接下钻查看 */
export interface TrajectoryChildSession {
  id: string
  title: string
  directory: string
  startedAt: string
  agent?: string
  model?: string
}

/**
 * 一次会话的完整轨迹视图数据。
 * pi 与 opencode 两个数据源都映射到这个结构，前端共用同一个 Trajectory 页面。
 */
export interface TrajectoryView {
  id: string
  title: string
  /** 数据源描述，例如 "pi" / "opencode" */
  subtitle?: string
  directory: string
  agent?: string
  model?: string
  startedAt: string
  endedAt: string
  records: TrajectoryRecord[]
  stats: TrajectoryStats
  childSessions?: TrajectoryChildSession[]
  /** 下钻查看的子会话，返回父视图可导航回去 */
  parentSessionId?: string
  /** 数据源带来的展示限制说明（例如 pi 没有首 token 时间） */
  notes?: string[]
}


// ---------------------------------------------------------------------------
// 存储面板：pi 会话文件大小 / 活跃时间 / 归档
// ---------------------------------------------------------------------------

/** 存储面板里的一行：一个 pi 会话文件 */
export interface StorageFile {
  /** 绝对路径（归档接口的入参） */
  file: string
  /** 展示名：首条用户消息或 session id */
  name: string
  /** 所属项目工作目录 */
  project: string
  sizeBytes: number
  /** 文件最后修改时间（ISO） */
  modifiedAt: string
  /** 会话开始时间（ISO），来自文件头或文件名 */
  startedAt?: string
  /** 是否为子 Agent / 嵌套会话文件 */
  nested?: boolean
}

/** 按项目分组的存储占用 */
export interface StorageProject {
  cwd: string
  sizeBytes: number
  files: StorageFile[]
}

/** 存储面板的一次完整快照 */
export interface StorageSummary {
  totalBytes: number
  fileCount: number
  archiveBytes: number
  archiveFileCount: number
  archiveDir: string
  projects: StorageProject[]
  topFiles: StorageFile[]
  /** opencode 数据库（只读参考，不参与归档） */
  opencodeDbBytes?: number
}

/** 归档操作结果 */
export interface ArchiveResult {
  archived: number
  bytes: number
  archiveDir: string
  /** 未能归档的文件与原因 */
  errors: string[]
}

// ---------------------------------------------------------------------------
// 存储面板：会话轻量预览（只读文件开头，不加载完整轨迹）
// ---------------------------------------------------------------------------

export type SessionPreviewRole =
  | 'user'
  | 'assistant'
  | 'thinking'
  | 'tool'
  | 'toolResult'
  | 'system'
  | 'context'
  | 'compaction'

export interface SessionPreviewItem {
  id: string
  role: SessionPreviewRole
  /** 条目 ISO 时间戳 */
  timestamp?: string
  /** 展示文本（已截断，避免大结果撑爆预览） */
  text: string
  toolName?: string
  isError?: boolean
}

export interface SessionPreviewHeader {
  id: string
  timestamp?: string
  cwd?: string
}

export interface SessionPreview {
  file: string
  source?: 'pi' | 'opencode'
  header: SessionPreviewHeader | null
  /** 实际读取的字节数（opencode 预览为 0） */
  bytesRead: number
  /** 只展示了开头一部分内容时为 true */
  truncated: boolean
  items: SessionPreviewItem[]
}

// ---------------------------------------------------------------------------
// 存储面板：opencode 只读存储统计
// ---------------------------------------------------------------------------

export interface OpencodeStorageSession {
  id: string
  title: string
  directory: string
  parentId?: string | null
  /** 按消息 / 片段 JSON 字节估算的会话内容大小 */
  sizeBytes: number
  messageCount: number
  partCount: number
  startedAt: string
  updatedAt: string
  archived?: boolean
  nested?: boolean
}

export interface OpencodeStorageProject {
  directory: string
  sizeBytes: number
  sessions: OpencodeStorageSession[]
}

export interface OpencodeStorageSummary {
  dbPath: string
  dbBytes: number
  walBytes: number
  snapshotBytes: number
  toolOutputBytes: number
  logBytes: number
  shellBytes: number
  sessionCount: number
  messageCount: number
  partCount: number
  /** 全部会话内容字节之和（估算） */
  contentBytes: number
  projects: OpencodeStorageProject[]
  topSessions: OpencodeStorageSession[]
}
