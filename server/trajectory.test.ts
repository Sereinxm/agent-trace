import assert from 'node:assert/strict'
import test from 'node:test'
import { findVirtualWindow } from '../src/lib/trajectory'

test('findVirtualWindow returns an empty range for no records', () => {
  assert.deepEqual(findVirtualWindow([0], 0, 500), { start: 0, end: 0, top: 0, bottom: 0 })
})

test('findVirtualWindow includes visible rows and overscan with spacer sizes', () => {
  const offsets = Array.from({ length: 101 }, (_, i) => i * 20)
  assert.deepEqual(findVirtualWindow(offsets, 200, 100, 2), {
    start: 8,
    end: 18,
    top: 160,
    bottom: 1640,
  })
})

test('findVirtualWindow clamps at both ends and normalizes negative scroll values', () => {
  const offsets = [0, 10, 20, 30]
  assert.deepEqual(findVirtualWindow(offsets, -10, 5, 1), {
    start: 0,
    end: 2,
    top: 0,
    bottom: 10,
  })
  assert.deepEqual(findVirtualWindow(offsets, 100, 20, 1), {
    start: 2,
    end: 3,
    top: 20,
    bottom: 0,
  })
})
