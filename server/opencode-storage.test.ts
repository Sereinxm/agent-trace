import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { summarizeOpencodeStorage } from './opencode-storage'

function fixtureDb(): { directory: string; database: string; sizes: { s1: number; s2: number; s3: number } } {
  const directory = mkdtempSync(path.join(os.tmpdir(), 'agent-trace-oc-storage-'))
  const database = path.join(directory, 'opencode.db')
  const db = new DatabaseSync(database)
  db.exec(`
    CREATE TABLE session_v2 (
      id TEXT PRIMARY KEY, project_id TEXT NOT NULL, workspace_id TEXT,
      parent_id TEXT, fork_session_id TEXT, fork_boundary TEXT,
      slug TEXT NOT NULL, directory TEXT NOT NULL, path TEXT, title TEXT,
      version TEXT NOT NULL, share_url TEXT, summary_additions INTEGER,
      summary_deletions INTEGER, summary_files INTEGER, summary_diffs TEXT,
      metadata TEXT, cost REAL DEFAULT 0 NOT NULL, tokens_input INTEGER DEFAULT 0 NOT NULL,
      tokens_output INTEGER DEFAULT 0 NOT NULL, tokens_reasoning INTEGER DEFAULT 0 NOT NULL,
      tokens_cache_read INTEGER DEFAULT 0 NOT NULL, tokens_cache_write INTEGER DEFAULT 0 NOT NULL,
      revert TEXT, permission TEXT, agent TEXT, model TEXT,
      time_created INTEGER NOT NULL, time_updated INTEGER NOT NULL,
      time_busy INTEGER, time_idle INTEGER, time_viewed INTEGER, idle_outcome TEXT,
      time_compacting INTEGER, time_archived INTEGER, time_suspended INTEGER, resume_attempts INTEGER
    );
    CREATE TABLE session_message (
      id TEXT PRIMARY KEY, session_id TEXT NOT NULL, type TEXT NOT NULL, seq INTEGER NOT NULL,
      time_created INTEGER NOT NULL, time_updated INTEGER NOT NULL, data TEXT NOT NULL
    );
    CREATE TABLE session_part (
      message_id TEXT NOT NULL, session_id TEXT NOT NULL, ordinal INTEGER NOT NULL,
      type TEXT NOT NULL, call_id TEXT, time_created INTEGER NOT NULL,
      time_updated INTEGER NOT NULL, data TEXT NOT NULL,
      PRIMARY KEY(message_id, ordinal)
    );
  `)
  const insertSession = db.prepare(`INSERT INTO session_v2 (
    id, project_id, parent_id, slug, directory, title, version, time_created, time_updated, time_archived
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
  insertSession.run('s1', 'p1', null, 's1', '/proj/a', 'Big session', '1', 1000, 5000, null)
  insertSession.run('s2', 'p1', 's1', 's2', '/proj/a', 'Child session', '1', 2000, 3000, null)
  insertSession.run('s3', 'p2', null, 's3', '/proj/b', null, '1', 4000, 8000, 9000)

  const insertMessage = db.prepare(`INSERT INTO session_message
    (id, session_id, type, seq, time_created, time_updated, data) VALUES (?, ?, ?, ?, ?, ?, ?)`)
  const insertPart = db.prepare(`INSERT INTO session_part
    (message_id, session_id, ordinal, type, call_id, time_created, time_updated, data)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)

  const m1 = JSON.stringify({ text: 'hello world' })
  const m2 = JSON.stringify({ text: 'assistant answer with some detail' })
  const m3 = JSON.stringify({ outcome: 'succeeded' })
  const m4 = JSON.stringify({ text: 'child prompt' })
  const m5 = JSON.stringify({ text: 'second project answer' })
  insertMessage.run('m1', 's1', 'user', 0, 1000, 1000, m1)
  insertMessage.run('m2', 's1', 'assistant', 1, 1100, 1200, m2)
  insertMessage.run('m3', 's1', 'idle', 2, 1300, 1300, m3)
  insertMessage.run('m4', 's2', 'user', 0, 2000, 2000, m4)
  insertMessage.run('m5', 's3', 'assistant', 0, 4000, 4100, m5)

  const p1 = JSON.stringify({ text: 'part text one' })
  const p2 = JSON.stringify({ text: 'part text two with more bytes' })
  const p3 = JSON.stringify({ text: 'third part' })
  insertPart.run('m2', 's1', 0, 'text', null, 1150, 1160, p1)
  insertPart.run('m2', 's1', 1, 'text', null, 1170, 1180, p2)
  insertPart.run('m5', 's3', 0, 'text', null, 4050, 4060, p3)
  db.close()

  // 附属目录用于验证单独统计
  mkdirSync(path.join(directory, 'snapshot', 'repo'), { recursive: true })
  writeFileSync(path.join(directory, 'snapshot', 'repo', 'a.bin'), Buffer.alloc(100))
  writeFileSync(path.join(directory, 'snapshot', 'repo', 'b.bin'), Buffer.alloc(50))
  mkdirSync(path.join(directory, 'log'), { recursive: true })
  writeFileSync(path.join(directory, 'log', 'run.log'), Buffer.alloc(30))
  mkdirSync(path.join(directory, 'shell'), { recursive: true })
  writeFileSync(path.join(directory, 'shell', 'sh.txt'), Buffer.alloc(20))
  mkdirSync(path.join(directory, 'tool-output'), { recursive: true })
  writeFileSync(path.join(directory, 'tool-output', 'out.txt'), Buffer.alloc(10))

  const size = (parts: string[]) => parts.reduce((sum, text) => sum + Buffer.byteLength(text), 0)
  const sizes = {
    s1: size([m1, m2, m3, p1, p2]),
    s2: size([m4]),
    s3: size([m5, p3]),
  }
  return { directory, database, sizes }
}

test('summarizeOpencodeStorage groups sessions, estimates content, and counts side directories', async () => {
  const fx = fixtureDb()
  try {
    const summary = await summarizeOpencodeStorage(fx.database)
    assert.equal(summary.sessionCount, 3)
    assert.equal(summary.messageCount, 4)
    assert.equal(summary.partCount, 3)
    assert.equal(summary.contentBytes, fx.sizes.s1 + fx.sizes.s2 + fx.sizes.s3)
    assert.equal(summary.dbPath, path.resolve(fx.database))
    assert.equal(summary.dbBytes > 0, true)
    assert.equal(summary.walBytes, 0)
    assert.equal(summary.snapshotBytes, 150)
    assert.equal(summary.logBytes, 30)
    assert.equal(summary.shellBytes, 20)
    assert.equal(summary.toolOutputBytes, 10)

    assert.equal(summary.projects.length, 2)
    assert.equal(summary.projects[0].directory, '/proj/a')
    assert.equal(summary.projects[0].sizeBytes, fx.sizes.s1 + fx.sizes.s2)
    assert.equal(summary.projects[0].sessions[0].id, 's1')
    assert.equal(summary.projects[0].sessions[0].sizeBytes, fx.sizes.s1)
    assert.equal(summary.projects[0].sessions[0].messageCount, 2)
    assert.equal(summary.projects[0].sessions[1].id, 's2')
    assert.equal(summary.projects[0].sessions[1].nested, true)
    assert.equal(summary.projects[1].directory, '/proj/b')
    assert.equal(summary.projects[1].sessions[0].title, '(无标题)')
    assert.equal(summary.projects[1].sessions[0].archived, true)

    assert.deepEqual(summary.topSessions.map((s) => s.id), ['s1', 's3', 's2'])
  } finally {
    rmSync(fx.directory, { recursive: true, force: true })
  }
})

test('summarizeOpencodeStorage returns an empty snapshot when the database is missing', async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'agent-trace-oc-missing-'))
  try {
    const summary = await summarizeOpencodeStorage(path.join(dir, 'missing.db'))
    assert.equal(summary.sessionCount, 0)
    assert.deepEqual(summary.projects, [])
    assert.deepEqual(summary.topSessions, [])
    assert.equal(summary.contentBytes, 0)
    assert.equal(summary.snapshotBytes, 0)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
