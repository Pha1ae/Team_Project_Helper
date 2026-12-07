import { actionMenu, dangerMenuItem, menuItem } from '../core/action-popover.js';
import { projectFile } from '../core/project-paths.js';
import { short } from '../core/dates.js';
import { tr } from '../i18n.js';
import { E, btn, blank, $, toast } from '../core/ui.js';
import { data, view, memberName } from '../core/state.js';
import { action } from '../core/api.js';
import { openModal, field, input, area, select, val, readFile } from '../core/dialog.js';

function groupFiles() {
  const groups = new Map();
  for (const f of data.files) {
    if (!groups.has(f.group)) groups.set(f.group, []);
    groups.get(f.group).push(f);
  }
  return [...groups.entries()]
    .map(([id, fs]) => [id, fs.sort((a, b) => a.created.localeCompare(b.created))])
    .sort((a, b) => b[1].at(-1).created.localeCompare(a[1].at(-1).created));
}
export function resourceType(file) {
  if (file.kind === 'link') {
    try {
      const host = new URL(file.url).hostname;
      if (host === 'figma.com' || host.endsWith('.figma.com')) return 'Figma';
    } catch { }
    return tr('링크');
  }
  return /\.pdf$/i.test(file.name) ? 'PDF' : tr('파일');
}

function files() {
  const { search } = view;
  const kinds = [['all', '전체 자료'], ['file', '파일'], ['link', '링크']];
  return `<div class="toolbar files-toolbar">
    <input type="search" class="search" id="fileSearch" aria-label="${E(tr('자료 검색'))}" placeholder="${E(tr('자료 검색…'))}" value="${E(search)}">
    <select id="fileKind" aria-label="${E(tr('자료 종류'))}">${kinds.map(([kind, label]) =>
      `<option value="${kind}" ${kind === view.fileKind ? 'selected' : ''}>${E(tr(label))}${kind === 'all' ? ' (' + data.files.length + ')' : ''}</option>`
    ).join('')}</select>
    ${btn(tr('+ 자료 추가'), 'new-file', '', 'primary')}
    </div>
    <div class="file-table-wrap"><div class="file-table-scroll" id="fileGroups" data-scroll-area="files">${fileRows(search)}</div></div>`;
}
function fileRows(query) {
  const normalized = query.trim().toLowerCase();
  const kind = view.fileKind;
  const rows = groupFiles().flatMap(([id, entries]) => entries
    .map((file, index) => ({ file, version: index + 1 }))
    .reverse()
    .filter(({ file }) => (kind === 'all' || file.kind === kind) &&
      [file.title, file.note, file.author, file.name, file.url].some((value) =>
        String(value ?? '').toLowerCase().includes(normalized),
      ),
    )
    .map(({ file: f, version }) => {
      const type = resourceType(f);
      const target = f.kind === 'file' ? projectFile(f.id) : f.url;
      return `<tr data-motion-key="${E(f.id)}">
        <td><div class="resource-label">
          <span class="resource-glyph" data-resource="${type === 'PDF' ? 'pdf' : f.kind === 'link' ? 'link' : 'file'}" aria-hidden="true">${type === 'PDF' ? 'PDF' : f.kind === 'link' ? '↗' : '▤'}</span>
          <div class="resource-name"><a href="${E(target)}" ${f.kind === 'link' ? 'target="_blank" rel="noopener noreferrer"' : 'download'}>${E(f.title)}</a>
            ${f.note ? `<small>${E(f.note)}</small>` : ''}
            ${entries.length > 1 ? `<small>${tr('버전')} ${version} / ${entries.length}</small>` : ''}
          </div></div></td>
        <td>${E(type)}</td><td>${E(memberName(f.author))}</td><td><time datetime="${E(f.created.slice(0, 10))}">${E(short(f.created.slice(0, 10)))}</time></td>
        <td>${actionMenu(`file-actions-${f.id}`, tr('자료 옵션') + ': ' + f.title,
          menuItem(tr('+ 수정본 추가'), { act: 'revision', id, icon: 'revision' }) + dangerMenuItem(tr('삭제'), { act: 'delete-file', id: f.id }))}</td>
      </tr>`;
    }));
  if (!rows.length) return blank(tr('검색 결과 또는 등록된 자료가 없습니다.'));
  return `<table class="file-table"><colgroup><col class="file-name-col"><col class="file-type-col"><col class="file-author-col"><col class="file-date-col"><col class="file-actions-col"></colgroup><thead><tr>
    <th scope="col">${tr('자료 이름')}</th><th scope="col">${tr('유형')}</th><th scope="col">${tr('등록자')}</th><th scope="col">${tr('등록일')}</th>
    <th scope="col"><span class="figma-visually-hidden">${tr('자료 옵션')}</span></th>
  </tr></thead><tbody>${rows.join('')}</tbody></table>`;
}

function fileDialog(group = '') {
  const existing = data.files.find((f) => f.group === group);
  openModal(
    group ? tr('수정본 추가') : tr('공유 자료 추가'),
    field(tr('자료명'), input('fTitle', existing?.title, 'text', true)) +
    field(tr('자료 종류'), select('fKind', ['링크', '파일'], '링크')) +
    `<div id="fileInput">${field('URL', input('fURL', '', 'url', true))}</div>` +
    field(tr('간단한 설명'), area('fNote')) +
    (!group
      ? field(
        tr('자료 묶음'),
        `<select id="fGroup"><option value="">${E(tr('새 묶음 만들기'))}</option>${groupFiles()
          .map(([id, fs]) => `<option value="${E(id)}">${E(fs[0].title)}</option>`)
          .join('')}</select>`,
      )
      : `<small>${E(tr('같은 자료 묶음에 추가됩니다.'))}</small>`),
    async () => {
      const kind = val('fKind') === '링크' ? 'link' : 'file',
        p = {
          title: val('fTitle'),
          note: val('fNote'),
          group: group || val('fGroup'),
          kind,
        };
      if (kind === 'link') p.url = val('fURL');
      else {
        const f = $('#fFile').files[0];
        p.content = await readFile(f, 10 * 1024 * 1024);
        p.name = f.name;
      }
      await action('file_add', p);
      toast(tr('공유 자료를 등록했습니다.'));
    },
  );
  $('#fKind').onchange = () =>
  ($('#fileInput').innerHTML =
    val('fKind') === '링크'
      ? field('URL', input('fURL', '', 'url', true))
      : field(tr('파일 (최대 10MB)'), '<input id="fFile" type="file" required>'));
}

export { files, fileDialog, updateFileSearch };

function updateFileSearch(query) {
  view.search = query;
  const results = $('#fileGroups');
  results.innerHTML = fileRows(query);
  results.scrollTop = 0;
}
