import assert from 'node:assert/strict'
import test from 'node:test'
import { buildPiTrajectory } from './parse'
import type { SessionEntry, SessionHeader } from '../shared/types'

const header: SessionHeader = {
  type: 'session',
  version: 3,
  id: 'pi-fixture',
  timestamp: '2026-12-01T10:00:00.000Z',
  cwd: '/fixture',
}

const entries: SessionEntry[] = [
  {
    type: 'message',
    id: 'user-1',
    parentId: null,
    timestamp: '2026-12-01T10:00:00.000Z',
    message: {
      role: 'user',
      content: 'check status',
      timestamp: Date.parse('2026-12-01T10:00:00.000Z'),
    },
  },
  {
    type: 'message',
    id: 'assistant-1',
    parentId: 'user-1',
    timestamp: '2026-12-01T10:00:01.000Z',
    message: {
      role: 'assistant',
      content: [
        { type: 'thinking', thinking: 'Inspecting.' },
        { type: 'toolCall', id: 'call-1', name: 'bash', arguments: { command: 'uptime' } },
      ],
      model: 'fixture-model',
      provider: 'fixture-provider',
      usage: {
        input: 20,
        output: 3,
        cacheRead: 4,
        cacheWrite: 0,
        totalTokens: 27,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
      },
      stopReason: 'toolUse',
      timestamp: Date.parse('2026-12-01T10:00:00.100Z'),
    },
  },
  {
    type: 'message',
    id: 'tool-result-1',
    parentId: 'assistant-1',
    timestamp: '2026-12-01T10:00:02.000Z',
    message: {
      role: 'toolResult',
      toolCallId: 'call-1',
      toolName: 'bash',
      content: [{ type: 'text', text: 'up 10 days' }],
      isError: false,
      timestamp: Date.parse('2026-12-01T10:00:02.000Z'),
    },
  },
  {
    type: 'message',
    id: 'assistant-2',
    parentId: 'tool-result-1',
    timestamp: '2026-12-01T10:00:03.000Z',
    message: {
      role: 'assistant',
      content: [{ type: 'text', text: 'Healthy.' }],
      model: 'fixture-model',
      usage: {
        input: 8,
        output: 2,
        cacheRead: 1,
        cacheWrite: 0,
        totalTokens: 11,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
      },
      stopReason: 'stop',
      timestamp: Date.parse('2026-12-01T10:00:02.500Z'),
    },
  },
]

test('buildPiTrajectory pairs tool results and preserves turns, usage, and timing limits', () => {
  const result = buildPiTrajectory(header, entries)

  assert.equal(result.subtitle, 'pi')
  assert.equal(result.stats.turns, 1)
  assert.equal(result.stats.tools, 1)
  assert.equal(result.stats.input, 28)
  assert.equal(result.stats.output, 5)
  assert.deepEqual(result.stats.models, ['fixture-model'])

  const tool = result.records.find((record) => record.kind === 'tool')
  assert.ok(tool)
  assert.equal(tool.tool?.status, 'completed')
  assert.match(tool.preview, /uptime/)
  assert.equal(tool.outputDetail, 'up 10 days')
  assert.equal(tool.durationMs, 1000)

  const assistant = result.records.find((record) => record.kind === 'assistant')
  assert.ok(assistant)
  assert.equal(assistant.ttftMs, null)
  assert.equal(assistant.decodeMs, null)
  assert.equal(assistant.usage?.input, 20)
})

test('buildPiTrajectory follows only the active branch', () => {
  const branched: SessionEntry[] = [
    entries[0],
    {
      type: 'message',
      id: 'abandoned',
      parentId: 'user-1',
      timestamp: '2026-12-01T10:00:01.000Z',
      message: {
        role: 'assistant',
        content: [{ type: 'text', text: 'abandoned answer' }],
        timestamp: Date.parse('2026-12-01T10:00:01.000Z'),
      },
    },
    {
      type: 'message',
      id: 'active',
      parentId: 'user-1',
      timestamp: '2026-12-01T10:00:02.000Z',
      message: {
        role: 'assistant',
        content: [{ type: 'text', text: 'active answer' }],
        timestamp: Date.parse('2026-12-01T10:00:02.000Z'),
      },
    },
  ]

  const result = buildPiTrajectory(header, branched)
  assert.equal(result.records.some((record) => record.preview.includes('abandoned answer')), false)
  assert.equal(result.records.some((record) => record.preview.includes('active answer')), true)
})
