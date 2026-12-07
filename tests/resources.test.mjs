import assert from 'node:assert/strict';
import test from 'node:test';

globalThis.location = { pathname: '/project/default' };
globalThis.sessionStorage = globalThis.localStorage = { getItem: () => null };
const { setProject, view } = await import('../web/js/core/state.js');
const { files } = await import('../web/js/features/files.js');

const entry = { group: 'group', note: '', author: 'member', url: '', name: '' };
setProject({
  revision: 0, files: [
    { ...entry, id: '1', title: 'Agenda', kind: 'link', created: '2026-12-01' },
    { ...entry, id: '2', title: 'Report', kind: 'file', created: '2026-12-02' },
  ]
});

test('query and kind must match the same resource', () => {
  view.search = ' Agenda ';
  view.fileKind = 'all';
  assert.match(files(), />Agenda<\/a>/);
  assert.doesNotMatch(files(), />Report<\/a>/);
  view.fileKind = 'file';
  assert.doesNotMatch(files(), />Report<\/a>/);
});

test('filters do not change the revision number or total', () => {
  view.search = 'report';
  view.fileKind = 'file';
  assert.match(files(), />Report<\/a>/);
  assert.match(files(), /2 \/ 2/);
  view.search = '';
  view.fileKind = 'link';
  assert.match(files(), /1 \/ 2/);
});
