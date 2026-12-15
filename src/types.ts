/**
 * 前端类型入口 —— 统一从 shared/ 再导出，
 * 组件内只需 `import type { X } from './types'`，避免散落的相对路径。
 */
export type * from '../shared/types'
