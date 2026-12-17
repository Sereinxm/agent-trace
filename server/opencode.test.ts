import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { mkdtempSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { getOpencodeSessionPreview, getOpencodeTrajectory, listOpencodeSessions } from './opencode'

function fixtureDb(): { directory: string; database: string } {
  const directory = mkdtempSync(path.join(os.tmpdir(), 'agent-trace-opencode-'))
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
  db.prepare(`INSERT INTO session_v2 (
    id, project_id, slug, directory, title, version, agent, model,
    cost, tokens_input, tokens_output, tokens_reasoning, tokens_cache_read,
    tokens_cache_write, time_created, time_updated
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
    'oc-fixture', 'project-fixture', 'fixture', '/fixture/project', 'Fixture title',
    '1', 'build', JSON.stringify({ id: 'fixture-model', providerID: 'provider' }),
    0.04, 35, 5, 2, 8, 3, 1000, 5000,
  )
  db.prepare(`INSERT INTO session_v2 (
    id, project_id, parent_id, slug, directory, title, version, agent, model,
    cost, tokens_input, tokens_output, tokens_reasoning, tokens_cache_read,
    tokens_cache_write, time_created, time_updated
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
    'oc-child', 'project-fixture', 'oc-fixture', 'child', '/fixture/project', 'Review child',
    '1', 'general', JSON.stringify({ id: 'child-model', providerID: 'provider' }),
    0, 3, 2, 0, 1, 0, 1800, 2200,
  )

  const insertMessage = db.prepare(`INSERT INTO session_message
    (id, session_id, type, seq, time_created, time_updated, data) VALUES (?, ?, ?, ?, ?, ?, ?)`)
  insertMessage.run('user-1', 'oc-fixture', 'user', 0, 1000, 1000,
    JSON.stringify({ time: { created: 1000 }, text: 'check status' }))
  insertMessage.run('assistant-1', 'oc-fixture', 'assistant', 1, 1100, 2100,
    JSON.stringify({
      time: { created: 1100, firstToken: 1300, completed: 2100 },
      agent: 'build', model: { id: 'fixture-model', providerID: 'provider' },
      finish: 'tool-calls', cost: 0.02,
      tokens: { input: 20, output: 3, reasoning: 1, cache: { read: 5, write: 2 } },
    }))
  insertMessage.run('idle-1', 'oc-fixture', 'idle', 2, 4000, 4000,
    JSON.stringify({ time: { created: 4000 }, outcome: 'succeeded' }))
  insertMessage.run('user-2', 'oc-fixture', 'user', 3, 4500, 4500,
    JSON.stringify({ time: { created: 4500 }, text: 'thanks' }))
  insertMessage.run('assistant-2', 'oc-fixture', 'assistant', 4, 4600, 5000,
    JSON.stringify({
      time: { created: 4600, firstToken: 4700, completed: 5000 },
      model: { id: 'fixture-model', providerID: 'provider' }, finish: 'stop',
      cost: 0.02, tokens: { input: 15, output: 2, reasoning: 1, cache: { read: 3, write: 1 } },
    }))

  const insertPart = db.prepare(`INSERT INTO session_part
    (message_id, session_id, ordinal, type, call_id, time_created, time_updated, data)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
  insertPart.run('assistant-1', 'oc-fixture', 0, 'reasoning', null, 1200, 1280,
    JSON.stringify({ type: 'reasoning', text: 'Inspecting.', time: { created: 1200, completed: 1280 } }))
  insertPart.run('assistant-1', 'oc-fixture', 1, 'tool', 'call-1', 1500, 3500,
    JSON.stringify({
      type: 'tool', id: 'call-1', name: 'shell',
      state: { status: 'completed', input: { command: 'uptime' }, content: [{ type: 'text', text: 'up 10 days' }] },
      time: { created: 1500, ran: 1600, completed: 3500 },
    }))
  insertPart.run('assistant-1', 'oc-fixture', 2, 'tool', 'call-child', 1700, 3600,
    JSON.stringify({
      type: 'tool', id: 'call-child', name: 'subagent',
      state: { status: 'completed', input: { description: 'Review child', prompt: 'Review.' }, content: [{ type: 'text', text: 'done' }] },
      time: { created: 1700, ran: 1750, completed: 3600 },
    }))
  insertPart.run('assistant-2', 'oc-fixture', 0, 'text', null, 4800, 5000,
    JSON.stringify({ type: 'text', text: 'Healthy.' }))
  db.close()
  return { directory, database }
}

test('opencode mapper projects messages, parts, timing, usage, and project summary', async () => {
  const fixture = fixtureDb()
  try {
    const groups = await listOpencodeSessions(fixture.database)
    assert.equal(groups.length, 1)
    assert.equal(groups[0].cwd, '/fixture/project')
    const parentSummary = groups[0].sessions.find((s) => s.id === 'oc-fixture')
    assert.ok(parentSummary)
    assert.equal(parentSummary.messageCount, 4)
    assert.equal(parentSummary.toolCalls, 2)

    const view = await getOpencodeTrajectory('oc-fixture', fixture.database)
    assert.ok(view)
    assert.equal(view.subtitle, 'opencode')
    assert.equal(view.stats.turns, 2)
    assert.equal(view.stats.tools, 2)
    assert.deepEqual(view.stats.models, ['fixture-model'])
    assert.equal(view.stats.input, 35)
    assert.equal(view.stats.output, 5)
    assert.equal(view.stats.cacheRead, 8)
    assert.equal(view.stats.cost, 0.04)

    const assistant = view.records.find((record) => record.recordId === 'msg:assistant-1')
    assert.ok(assistant)
    assert.equal(assistant.turn, 1)
    assert.equal(assistant.ttftMs, 200)
    assert.equal(assistant.decodeMs, 800)
    assert.equal(assistant.durationMs, 1000)
    assert.deepEqual(assistant.usage, {
      input: 20, output: 3, reasoning: 1, cacheRead: 5, cacheWrite: 2, cost: 0.02,
    })

    const tool = view.records.find((record) => record.kind === 'tool')
    assert.ok(tool)
    assert.equal(tool.turn, 1)
    assert.equal(tool.tool?.name, 'shell')
    assert.equal(tool.tool?.status, 'completed')
    assert.equal(tool.durationMs, 2000)
    assert.match(tool.inputDetail ?? '', /uptime/)
    assert.equal(tool.outputDetail, 'up 10 days')
    assert.equal(view.records.find((record) => record.kind === 'user' && record.turn === 2)?.preview, 'thanks')
    const subagent = view.records.find((record) => record.tool?.name === 'subagent')
    assert.ok(subagent)
    assert.equal(subagent.tool?.hasSubCalls, true)
    assert.deepEqual(subagent.subCalls?.map((child) => child.sessionId), ['oc-child'])
    const childView = await getOpencodeTrajectory('oc-child', fixture.database)
    assert.equal(childView?.parentSessionId, 'oc-fixture')
  } finally {
    rmSync(fixture.directory, { recursive: true, force: true })
  }
})


test('opencode preview returns bounded opening items', async () => {
  const fixture = fixtureDb()
  try {
    const preview = await getOpencodeSessionPreview('oc-fixture', 12, fixture.database)
    assert.ok(preview)
    assert.equal(preview.source, 'opencode')
    assert.equal(preview.header?.id, 'oc-fixture')
    assert.equal(preview.header?.cwd, '/fixture/project')
    assert.deepEqual(
      preview.items.map((item) => item.role),
      ['user', 'thinking', 'tool', 'toolResult', 'tool', 'toolResult', 'user', 'assistant'],
    )
    assert.equal(preview.items[0].text, 'check status')
    assert.equal(preview.items[1].text, 'Inspecting.')
    assert.equal(preview.items[2].toolName, 'shell')
    assert.match(preview.items[2].text, /uptime/)
    assert.equal(preview.items[3].text, 'up 10 days')
    assert.equal(preview.items[3].isError, undefined)
    assert.equal(preview.items[7].text, 'Healthy.')
    assert.equal(preview.truncated, false)

    const limited = await getOpencodeSessionPreview('oc-fixture', 3, fixture.database)
    assert.equal(limited?.items.length, 3)
    assert.equal(limited?.truncated, true)
    assert.equal(await getOpencodeSessionPreview('missing', 12, fixture.database), null)
  } finally {
    rmSync(fixture.directory, { recursive: true, force: true })
  }
})
