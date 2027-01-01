import assert from 'node:assert/strict'
import test from 'node:test'
import { firstFallback } from '../src/shared/aggregators'
import type { SubLine } from '../src/shared/types'

const available: SubLine = { id: 'second', name: '备用', result: { status: 'ready', ms: 20 } }
const previous = { id: 'a', url: 'https://a.test/' }
const state = {
  selected: previous,
  auto: true,
  results: { a: { status: 'timeout' }, b: { status: 'timeout' } },
  subLines: {}
} as const

test('历史首选超时后可切到另一聚合线路，播放中或手动锁定时不抢线', () => {
  assert.equal(firstFallback(state, 'b', [available]), available)
  assert.equal(firstFallback({ ...state, auto: false }, 'b', [available]), undefined)
  const videoInfo = { width: 640, height: 360 }
  assert.equal(firstFallback({ ...state, videoInfo }, 'b', [available]), undefined)
  const playing = { ...state, subLines: { a: [available] } }
  assert.equal(firstFallback(playing, 'b', [available]), undefined)
  assert.equal(firstFallback(playing, 'a', [available]), undefined)
})
