import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { parsePreviewText, readSessionPreview } from './preview'

const T = '2026-01-01T00:00:00.000Z'
const MS = Date.parse(T)

const session = [
  { type: 'session', version: 3, id: 'preview-test', timestamp: T, cwd: '/demo/project' },
  {
    type: 'message',
    id: 'm1',
    parentId: null,
    timestamp: T,
    message: { role: 'user', content: 'check disk usage', timestamp: MS },
  },
  {
    type: 'message',
    id: 'm2',
    parentId: 'm1',
    timestamp: T,
    message: {
      role: 'assistant',
      content: [
        { type: 'thinking', thinking: 'Need to inspect the sessions directory first.' },
        { type: 'toolCall', id: 'call-1', name: 'read', arguments: { filePath: 'src/style.css' } },
      ],
      model: 'demo-model',
      stopReason: 'toolUse',
      timestamp: MS,
    },
  },
  {
    type: 'message',
    id: 'm3',
    parentId: 'm2',
    timestamp: T,
    message: {
      role: 'toolResult',
      toolCallId: 'call-1',
      toolName: 'read',
      content: [{ type: 'text', text: 'file content' }],
      isError: false,
      timestamp: MS,
    },
  },
  {
    type: 'message',
    id: 'm4',
    parentId: 'm3',
    timestamp: T,
    message: {
      role: 'assistant',
      content: [{ type: 'text', text: 'Done.' }],
      model: 'demo-model',
      stopReason: 'stop',
      timestamp: MS,
    },
  },
]

const text = session.map((line) => JSON.stringify(line)).join('\n') + '\n'

test('parsePreviewText lists readable items and tool summaries', () => {
  const preview = parsePreviewText('/demo/session.jsonl', text)
  assert.equal(preview.header?.id, 'preview-test')
  assert.deepEqual(
    preview.items.map((item) => item.role),
    ['user', 'thinking', 'tool', 'toolResult', 'assistant'],
  )
  assert.equal(preview.items[1].text, 'Need to inspect the sessions directory first.')
  assert.equal(preview.items[2].toolName, 'read')
  assert.match(preview.items[2].text, /read · src\/style\.css/)
  assert.equal(preview.items[3].text, 'file content')
  assert.equal(preview.items[3].isError, undefined)
  assert.equal(preview.items[4].text, 'Done.')
})

test('parsePreviewText respects the item limit and clips long text', () => {
  const long = 'x'.repeat(800)
  const longText = [
    session[0],
    {
      type: 'message',
      id: 'm1',
      parentId: null,
      timestamp: T,
      message: { role: 'user', content: long, timestamp: MS },
    },
  ]
    .map((line) => JSON.stringify(line))
    .join('\n')
  const preview = parsePreviewText('/demo/long.jsonl', longText, 1)
  assert.equal(preview.items.length, 1)
  assert.equal(preview.items[0].text.length, 601)
  assert.equal(preview.items[0].text.endsWith('…'), true)
})

test('readSessionPreview reads the file head and returns metadata', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'agent-trace-preview-'))
  const file = path.join(dir, 'demo.jsonl')
  await fs.writeFile(file, text)
  try {
    const preview = await readSessionPreview(file)
    assert.equal(preview.header?.id, 'preview-test')
    assert.equal(preview.truncated, false)
    assert.equal(preview.bytesRead, Buffer.byteLength(text))
    assert.equal(preview.items.length, 5)
  } finally {
    await fs.rm(dir, { recursive: true, force: true })
  }
})
