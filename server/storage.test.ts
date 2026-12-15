import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { archivePiSessions, summarizeStorage } from './storage'

const OLD = new Date('2026-01-01T00:00:00.000Z')

async function fixture() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'agent-trace-storage-'))
  const sessions = path.join(dir, 'sessions')
  const archive = path.join(dir, 'archive')
  const project = path.join(sessions, '--fixture-project--')
  await fs.mkdir(project, { recursive: true })
  const file = path.join(project, '2026-01-01T00-00-00-000Z_abcdef12-0000.jsonl')
  const lines = [
    JSON.stringify({
      type: 'session',
      version: 3,
      id: 'abcdef12-0000',
      timestamp: OLD.toISOString(),
      cwd: '/fixture/project',
    }),
    JSON.stringify({
      type: 'message',
      id: 'm1',
      parentId: null,
      timestamp: OLD.toISOString(),
      message: { role: 'user', content: 'check disk usage', timestamp: OLD.getTime() },
    }),
    JSON.stringify({
      type: 'message',
      id: 'm2',
      parentId: 'm1',
      timestamp: OLD.toISOString(),
      message: {
        role: 'assistant',
        content: [{ type: 'text', text: 'done' }],
        timestamp: OLD.getTime(),
      },
    }),
  ]
  await fs.writeFile(file, lines.join('\n') + '\n')
  await fs.utimes(file, OLD, OLD)
  return { dir, sessions, archive, project, file }
}

test('summarizeStorage groups by project and keeps top files', async () => {
  const fx = await fixture()
  try {
    const summary = await summarizeStorage({
      sessionsDir: fx.sessions,
      archiveDir: fx.archive,
    })
    assert.equal(summary.fileCount, 1)
    assert.equal(summary.totalBytes > 0, true)
    assert.equal(summary.projects.length, 1)
    assert.equal(summary.projects[0].cwd, '/fixture/project')
    assert.equal(summary.projects[0].files[0].name, 'check disk usage')
    assert.equal(summary.topFiles[0].file, fx.file)
    assert.equal(summary.archiveDir, path.resolve(fx.archive))
  } finally {
    await fs.rm(fx.dir, { recursive: true, force: true })
  }
})

test('archivePiSessions moves old files, writes a manifest, and removes empty dirs', async () => {
  const fx = await fixture()
  try {
    const result = await archivePiSessions([fx.file], fx.sessions, fx.archive)
    assert.equal(result.archived, 1)
    assert.equal(result.errors.length, 0)
    assert.equal(result.bytes > 0, true)
    await assert.rejects(fs.stat(fx.file))
    const archived = path.join(fx.archive, '--fixture-project--', path.basename(fx.file))
    assert.equal((await fs.stat(archived)).size, result.bytes)
    const manifest = await fs.readFile(path.join(fx.archive, 'archive-manifest.jsonl'), 'utf8')
    assert.match(manifest, /2026-01-01T00-00-00-000Z_abcdef12-0000\.jsonl/)
    await assert.rejects(fs.stat(fx.project))
  } finally {
    await fs.rm(fx.dir, { recursive: true, force: true })
  }
})

test('archivePiSessions skips recent files and paths outside sessions', async () => {
  const fx = await fixture()
  const young = path.join(fx.project, 'young.jsonl')
  await fs.writeFile(young, '{"type":"session","id":"young"}\n')
  try {
    const result = await archivePiSessions(
      [young, path.join(fx.dir, 'outside.jsonl')],
      fx.sessions,
      fx.archive,
    )
    assert.equal(result.archived, 0)
    assert.equal(result.errors.length, 2)
    assert.equal((await fs.stat(young)).size > 0, true)
  } finally {
    await fs.rm(fx.dir, { recursive: true, force: true })
  }
})