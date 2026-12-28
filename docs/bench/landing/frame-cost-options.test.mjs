import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseVariant, installAblations } from './frame-cost-options.mjs'

test('only named, loopback variants and bounded diagnostic data are accepted', () => {
  for (const url of ['http://127.0.0.1:18801/', 'https://localhost:18801/', 'http://[::1]:18801/']) {
    assert.equal(parseVariant('baseline=' + url).url, url)
  }
  assert.equal(parseVariant('candidate=http://127.0.0.1:18801/#skip504+nolabels').name,'candidate')
  for (const value of ['candidate', '=http://localhost/', 'bad name=http://localhost/', 'candidate=file:///tmp/test', 'candidate=http://example.invalid/', 'candidate=http://user@localhost/', 'candidate=http://localhost/#unknown', 'candidate=http://localhost/#skip0', 'candidate=http://localhost/#skip12345678']) {
    assert.throws(() => parseVariant(value))
  }
})

test('static diagnostics retain draw behavior, selection and clean location', () => {
  const recorded = []
  function mock(hash) {
    class Context {
      drawElements(...a) { recorded.push(a) }
      drawArrays(...a) { recorded.push(a) }
      drawArraysInstanced(...a) { recorded.push(a) }
      drawElementsInstanced(...a) { recorded.push(a) }
    }
    globalThis.WebGL2RenderingContext = Context
    globalThis.location = {hash,pathname:'/',search:'?landing=1'}
    globalThis.history = {state:{fixture:true},replaceState(state,_title,url){assert.deepEqual(state,{fixture:true});assert.equal(url,'/?landing=1')}}
    installAblations()
    return new Context()
  }
  try {
    mock('').drawElements(4,504,0,0)
    assert.equal(recorded.length,1)
    const filtered=mock('#skip504')
    filtered.drawElements(4,504,0,0)
    filtered.drawElements(4,6,0,0)
    assert.deepEqual(recorded,[[4,504,0,0],[4,6,0,0]])
    mock('#nodraw').drawElements(4,6,0,0)
    assert.equal(recorded.length,2)
    mock('#extradraws').drawElements(4,6,0,0)
    assert.equal(recorded.length,5)
    assert.throws(()=>mock('#unknown'))
  } finally {
    delete globalThis.WebGL2RenderingContext
    delete globalThis.location
    delete globalThis.history
  }
})
