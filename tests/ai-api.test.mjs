import assert from 'node:assert/strict';
import test from 'node:test';

globalThis.location = { pathname: '/project/default' };
globalThis.sessionStorage = { getItem: () => null };
globalThis.localStorage = { getItem: () => 'en' };
const { aiDraft } = await import('../web/js/core/api.js');

const stream = (...events) => {
  const bytes = new TextEncoder().encode(events.map(event => JSON.stringify(event) + '\n').join(''));
  return new Response(new ReadableStream({
    start(controller) {
      for (let i = 0; i < bytes.length; i += 7) controller.enqueue(bytes.slice(i, i + 7));
      controller.close();
    },
  }), { headers: { 'Content-Type': 'application/x-ndjson; charset=utf-8' } });
};

test('retry progress comes from one HTTP request, even across split stream chunks', async (t) => {
  const retries = [];
  const fetch = t.mock.method(globalThis, 'fetch', async () => stream(
    { type: 'retry', attempt: 1 }, { type: 'retry', attempt: 2 },
    { type: 'result', result: { summary: '테스트' }, revision: 3 },
  ));
  assert.deepEqual(await aiDraft('assistant', { text: 'My input' }, undefined, { onRetry: n => retries.push(n) }),
    { result: { summary: '테스트' }, revision: 3 });
  assert.deepEqual(retries, [1, 2]);
  assert.equal(fetch.mock.callCount(), 1);
});

test('provider and tunnel errors show safe localized messages', async (t) => {
  const fetch = t.mock.method(globalThis, 'fetch');
  fetch.mock.mockImplementationOnce(async () => stream(
    { type: 'retry', attempt: 1 }, { type: 'error', status: 503, code: 'AI_BUSY', error: 'secret key' },
  ));
  await assert.rejects(aiDraft('assistant'), { code: 'AI_BUSY', message: 'The AI service is temporarily busy. Try again shortly.' });
  fetch.mock.mockImplementationOnce(async () => new Response('<html>secret key</html>', { status: 429 }));
  await assert.rejects(aiDraft('schedule'), { code: 'AI_LIMIT', message: 'The AI usage limit has been reached. Try again later.' });
  fetch.mock.mockImplementationOnce(async () => { throw new TypeError('secret network detail'); });
  await assert.rejects(aiDraft('assistant'), { code: 'AI_NETWORK', message: 'Could not connect to the AI service. Check your network connection.' });
});

test('client timeout aborts generation without automatic duplicate submission', async (t) => {
  const original = globalThis.setTimeout;
  t.mock.method(globalThis, 'setTimeout', (fn, ms) => original(fn, ms === 60000 ? 1 : ms));
  const fetch = t.mock.method(globalThis, 'fetch', (_url, { signal }) => new Promise((_resolve, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason), { once: true });
  }));
  await assert.rejects(aiDraft('assistant'), { code: 'AI_TIMEOUT', message: 'The AI response timed out. Try again.' });
  assert.equal(fetch.mock.callCount(), 1);
});
