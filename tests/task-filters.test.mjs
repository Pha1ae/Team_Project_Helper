import assert from 'node:assert/strict';
import test from 'node:test';

globalThis.location = { pathname: '/project/default' };
globalThis.sessionStorage = globalThis.localStorage = { getItem: () => null };
const { setProject, view } = await import('../web/js/core/state.js');
const { tasks, visibleTaskKeys } = await import('../web/js/features/tasks.js');

const actor = 'Me';
view.actor = actor;
setProject({
  revision: 0,
  members: [actor, 'B & C', '전체'],
  tasks: [
    { id: 'mine', person: actor, name: 'My work', status: '할 일' },
    { id: 'peer', person: 'B & C', name: 'Peer work', status: '할 일' },
    { id: 'other', person: '전체', name: 'Other work', status: '완료' },
  ],
});

test('task segments list the signed-in member only once and select all by default', () => {
  assert.equal((tasks().match(/data-id="Me"/g) ?? []).length, 1);
  assert.match(tasks(), /data-act="task-scope" aria-pressed="true"/);
  assert.deepEqual([...visibleTaskKeys()], ['mine', 'peer', 'other']);
});

test('task segments use exact member keys and escape labels; all is not a member name', () => {
  view.filter = 'B & C';
  assert.match(tasks(), /data-id="B &amp; C" aria-pressed="true"/);
  assert.deepEqual([...visibleTaskKeys()], ['peer']);
  view.filter = '전체';
  assert.deepEqual([...visibleTaskKeys()], ['other']);
  view.filter = actor;
  assert.deepEqual([...visibleTaskKeys()], ['mine']);
});
