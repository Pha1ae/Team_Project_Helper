"""HTTP regression tests with disposable storage, SMTP, and AI."""

import base64
import contextlib
import io
import json
import tempfile
import threading
import time
import unittest
from dataclasses import replace
from http.server import ThreadingHTTPServer
from pathlib import Path
from unittest.mock import patch
from urllib.error import HTTPError
from urllib.request import Request, urlopen

from backend import config, http, projects
from backend.accounts import Accounts, AuthSettings, REMEMBER_SECONDS, SESSION_SECONDS
from backend.mailer import MailUnavailable

OWNER = 'owner@example.com'
GUEST = 'guest@example.com'
OUTSIDER = 'outsider@example.com'


class QuietHandler(http.Handler):
    def log_message(self, *args):
        pass


class FakeMailer:
    def __init__(self):
        self.codes = {}
        self.invites = []

    def login_code(self, email, code):
        self.codes[email] = code

    def invite(self, email, name, url):
        self.invites.append((email, name, url))


class WorkspaceTest(unittest.TestCase):
    def setUp(self):
        stack = contextlib.ExitStack()
        self.addCleanup(stack.close)
        folder = Path(stack.enter_context(tempfile.TemporaryDirectory()))
        stack.enter_context(patch.multiple(projects, DATA=folder, REGISTRY=folder / 'projects.json'))
        stack.enter_context(patch.object(config, 'MOCK', True))
        self.mailer = FakeMailer()
        self.accounts = Accounts(folder / 'accounts.sqlite3', b'x' * 32)
        self.server = stack.enter_context(ThreadingHTTPServer(('127.0.0.1', 0), QuietHandler))
        host = f'127.0.0.1:{self.server.server_port}'
        self.url = f'http://{host}'
        self.server.settings = AuthSettings(self.url, host, False, False, b'x' * 32)
        self.server.accounts = self.accounts
        self.server.mailer = self.mailer
        worker = threading.Thread(target=self.server.serve_forever, kwargs={'poll_interval': .05}, daemon=True)
        worker.start()
        self.addCleanup(worker.join)
        self.addCleanup(self.server.shutdown)
        self.cookie = None

    def request(self, path, payload=None, status=200, raw=False, cookie=True, headers=None, with_headers=False):
        body = None if payload is None else json.dumps(payload).encode()
        base = {'Content-Type': 'application/json', 'Origin': self.server.settings.origin}
        session = self.cookie if cookie is True else cookie
        if session:
            base['Cookie'] = session
        request = Request(self.url + path, body, {**base, **(headers or {})})
        try:
            response = urlopen(request, timeout=5)
        except HTTPError as error:
            response = error
        with response:
            self.assertEqual(response.status, status, path)
            result = response.read() if raw else json.load(response)
            return (result, response.headers) if with_headers else result

    def login(self, email):
        self.request('/api/auth/code', {'email': email}, cookie=None)
        _, headers = self.request('/api/auth/verify', {'email': email, 'code': self.mailer.codes[email]},
                                  cookie=None, with_headers=True)
        return headers['Set-Cookie'].split(';')[0]

    def create_project(self, name='Isolated test project'):
        if not self.cookie:
            self.cookie = self.login(OWNER)
        return self.request('/api/projects', {'name': name}, status=201)['id']

    def action(self, project_id, op, data, status=200, cookie=True, actor='ignored actor'):
        return self.request(f'/api/projects/{project_id}/action', {
            'op': op, 'actor': actor, 'data': data,
        }, status=status, cookie=cookie)

    def test_ngrok_auth_ip_limit_is_not_split_by_forwarded_prefix(self):
        self.server.settings = replace(self.server.settings, origin=self.url.replace('http:', 'https:'),
                                       secure=True, trust_ngrok=True)
        for i in range(16):
            self.request('/api/auth/code', {'email': f'visitor{i}@example.com'},
                         headers={'X-Forwarded-For': f'198.51.100.{i + 1}, 203.0.113.7'},
                         status=200 if i < 15 else 429)
        self.request('/api/auth/code', {'email': 'visitor15@example.com'},
                     headers={'X-Forwarded-For': '198.51.100.16, 203.0.113.8'})

    def test_login_and_session_security(self):
        self.server.settings = replace(self.server.settings, origin=self.url.replace('http:', 'https:'), secure=True)
        self.request('/api/projects', status=401)
        self.request('/api/auth/code', {'email': OWNER}, status=403, headers={'Origin': 'https://other.example.com'})
        self.request('/api/auth/code', {'email': OWNER}, status=421, headers={'Host': 'other.example.com'})
        issued = self.request('/api/auth/code', {'email': OWNER.upper()})
        self.assertNotIn('code', issued)
        throttle, headers = self.request('/api/auth/code', {'email': OWNER}, status=429, with_headers=True)
        self.assertGreater(int(headers['Retry-After']), 0)
        code = self.mailer.codes[OWNER]
        proof = {'email': OWNER, 'code': code}
        result, headers = self.request('/api/auth/verify', proof, with_headers=True)
        self.assertNotIn('token', result)
        cookie = headers['Set-Cookie']
        for flag in ('__Host-tph_session=', 'Secure', 'HttpOnly', 'SameSite=Lax', 'Path=/', f'Max-Age={SESSION_SECONDS}'):
            self.assertIn(flag, cookie)
        self.assertIn('max-age=', headers['Strict-Transport-Security'])
        self.cookie = cookie.split(';')[0]
        token = self.cookie.split('=', 1)[1]
        with self.accounts.connection() as db:
            self.assertEqual(db.execute('SELECT token FROM sessions').fetchone()['token'], self.accounts.token_hash(token))
        listed = self.request('/api/projects')
        self.assertEqual(listed['email'], OWNER)
        self.assertEqual(len(listed['projects']), 1)
        self.assertTrue(listed['projects'][0]['isSample'])
        self.request('/api/auth/verify', proof, status=400)
        self.request('/api/auth/logout', {}, headers={'Origin': 'https://other.example.com'}, status=403)
        self.assertEqual(self.request('/api/projects')['email'], OWNER)
        self.request('/api/auth/logout', {})
        self.request('/api/projects', status=401)

    def test_remembered_browser_is_required_and_can_be_revoked(self):
        self.server.settings = replace(self.server.settings, origin=self.url.replace('http:', 'https:'), secure=True)
        now = time.time()
        with patch('backend.accounts.time.time', return_value=now):
            issued = self.request('/api/auth/code', {'email': OWNER})
            self.assertFalse(issued['signedIn'])
            _, headers = self.request('/api/auth/verify', {
                'email': OWNER, 'code': self.mailer.codes[OWNER], 'remember': True,
            }, with_headers=True)
            session, browser = headers.get_all('Set-Cookie')
        self.assertIn(f'Max-Age={REMEMBER_SECONDS}', browser)
        for flag in ('__Host-tph_browser=', 'Secure', 'HttpOnly', 'SameSite=Lax', 'Path=/'):
            self.assertIn(flag, browser)
        session_pair, browser_pair = [value.split(';')[0] for value in (session, browser)]
        both = session_pair + '; ' + browser_pair
        self.request('/api/auth/logout', {'keepRemembered': True}, cookie=both)
        self.request('/api/projects', status=401, cookie=both)
        self.assertFalse(self.request('/api/auth/code', {'email': GUEST}, cookie=browser_pair)['signedIn'])
        with patch('backend.accounts.time.time', return_value=now + 61):
            untrusted = self.request('/api/auth/code', {'email': OWNER}, cookie=None)
            self.assertFalse(untrusted['signedIn'])  # A registered address isn't a credential.
            with patch.object(self.mailer, 'login_code', side_effect=AssertionError('no email on resume')):
                resumed, headers = self.request('/api/auth/code', {'email': OWNER}, cookie=browser_pair, with_headers=True)
            self.assertTrue(resumed['signedIn'])
            new_session, new_browser = headers.get_all('Set-Cookie')
            self.assertIn(f'Max-Age={REMEMBER_SECONDS - 61}', new_browser)
            self.assertNotEqual(new_browser.split(';')[0], browser_pair)
            combined = '; '.join(value.split(';')[0] for value in (new_session, new_browser))
            self.assertEqual(self.request('/api/projects', cookie=combined)['email'], OWNER)
            self.request('/api/auth/logout', {}, cookie=combined)
            self.request('/api/projects', status=401, cookie=combined)
        with patch('backend.accounts.time.time', return_value=now + 122):
            after_revoke = self.request('/api/auth/code', {'email': OWNER}, cookie=new_browser.split(';')[0])
            self.assertFalse(after_revoke['signedIn'])
        token = browser_pair.split('=', 1)[1]
        self.assertIsNone(self.accounts.resume_browser(OWNER, token, '127.0.0.1'))  # Original token was rotated.

    def test_invitations_and_server_side_access(self):
        project = self.create_project()
        root = f'/api/projects/{project}'
        owner = self.request(root)['actor']
        outsider = self.login(OUTSIDER)
        self.assertEqual([p for p in self.request('/api/projects', cookie=outsider)['projects'] if not p.get('isSample')], [])
        self.request(root, status=404, cookie=outsider)
        self.request(root + '/state', status=404, cookie=outsider)
        self.request(root + '/ai', {'kind': 'assistant'}, status=404, cookie=outsider)
        self.request(root + '/action', {'op': 'template'}, status=404, cookie=outsider)
        self.request(root + '/state', status=401, cookie=None)
        self.request('/api/state', status=401, cookie=None)
        self.request('/api/action', {'op': 'template'}, status=404, cookie=outsider)

        doc = self.action(project, 'file_add', {
            'title': 'Private', 'kind': 'file', 'name': 'test.txt', 'content': 'dGVzdA==',
        })['files'][0]
        url = f'/project/{project}/files/{doc["id"]}'
        self.request(url, status=401, cookie=None)
        self.request(url, status=404, cookie=outsider)
        self.request(root + '/invite', {'email': GUEST})
        self.assertEqual(self.mailer.invites[-1], (GUEST, 'Isolated test project', self.url + '/project/' + project))
        self.assertEqual(self.request(root + '/state')['members'], [owner])  # No access before verification.
        guest = self.login(GUEST)
        self.assertIn(project, {p['id'] for p in self.request('/api/projects', cookie=guest)['projects']})
        self.assertEqual(self.request(url, cookie=guest, raw=True), b'test')
        self.request(root + '/invite', {'email': OUTSIDER}, status=403, cookie=guest)
        guest_actor = self.request(root, cookie=guest)['actor']
        self.assertNotEqual(guest_actor, owner)
        note = self.action(project, 'note_save', {'title': 'Note', 'body': 'Body'}, cookie=guest, actor=owner)['notes'][0]
        self.assertEqual(note['author'], guest_actor)

    def test_profile_names_update_joined_projects_without_renaming_actors(self):
        project = self.create_project()
        another = self.create_project('Other workspace')
        root = f'/api/projects/{project}'
        actor = self.request(root)['actor']
        self.request(root + '/invite', {'email': GUEST})
        guest = self.login(GUEST)
        note = self.action(project, 'note_save', {'title': 'Legacy name', 'body': 'Text'})['notes'][0]
        sample = self.sample()
        self.assertEqual(self.request('/api/profile'), {'displayName': ''})
        self.request('/api/profile', {'displayName': 'x' * 41}, status=400)
        self.request('/api/profile', {'displayName': 'Blocked'}, status=401, cookie=None)
        before = self.request(root + '/state')['revision']
        self.assertEqual(self.request('/api/profile', {'displayName': '  한글 Name  '}), {'displayName': '한글 Name'})
        shared = self.request(root + '/state', cookie=guest)
        self.assertEqual(shared['memberNames'], {actor: '한글 Name'})
        self.assertGreater(shared['revision'], before)
        self.assertEqual(shared['notes'][0]['author'], note['author'])
        self.assertEqual(self.request(f'/api/projects/{another}/state')['memberNames'], {actor: '한글 Name'})
        self.assertEqual(self.request(root)['actor'], actor)
        self.assertTrue(self.request(root)['isOwner'])
        self.assertNotIn('memberNames', self.request(f'/api/projects/{sample["id"]}/state'))
        self.action(project, 'note_save', {'id': note['id'], 'title': 'Edited', 'body': 'Text'})
        self.assertNotIn('memberNames', projects.ProjectStore(project).read())
        self.server.accounts = Accounts(self.accounts.path, self.accounts.secret)
        self.assertEqual(self.request('/api/profile'), {'displayName': '한글 Name'})

    def test_note_attachments_persist_and_use_project_authorization(self):
        project = self.create_project()
        root = f'/api/projects/{project}'
        store = projects.ProjectStore(project)
        owner = self.cookie
        guest = self.login(GUEST)
        outsider = self.login(OUTSIDER)
        self.request(root + '/invite', {'email': GUEST})
        attachments = [{'name': '회의.docx', 'content': 'dGVzdA=='}, {'name': 'slides.pdf', 'content': 'c2xpZGVz'}]
        note = self.action(project, 'note_save', {'title': 'Attachments only', 'attachments': attachments})['notes'][0]
        edited = self.action(project, 'note_save', {'id': note['id'], 'title': 'With body', 'body': 'Updated'})['notes'][0]
        self.assertEqual(edited['attachments'], note['attachments'])
        ids = [f['id'] for f in edited['attachments']]
        url = f'/project/{project}/files/{ids[0]}'
        self.server.accounts = Accounts(self.accounts.path, self.accounts.secret)
        data, headers = self.request(url, cookie=guest, raw=True, with_headers=True)
        self.assertEqual(data, b'test')
        self.assertIn('%ED%9A%8C', headers['Content-Disposition'])
        self.request(url, cookie=outsider, status=404)
        self.request(url, cookie=None, status=401)
        self.action(project, 'note_save', {**edited, 'attachments': [], 'removeAttachments': ['not-on-note']}, status=400)
        edit = {'id': note['id'], 'title': 'Replacement', 'body': 'Updated',
                'removeAttachments': [ids[0]], 'attachments': [attachments[0]]}
        with patch.object(projects.ProjectStore, 'write', side_effect=OSError('test metadata write failure')):
            with contextlib.redirect_stdout(io.StringIO()):
                self.action(project, 'note_save', edit, status=500)
        self.assertEqual({p.name for p in store.uploads.iterdir()}, set(ids))
        new = self.action(project, 'note_save', edit, cookie=owner)['notes'][0]
        self.assertEqual([f['name'] for f in new['attachments']], ['slides.pdf', '회의.docx'])
        self.request(url, status=404)
        self.action(project, 'note_delete', {'id': note['id']})
        self.assertEqual(list(store.uploads.iterdir()), [])

    def test_meeting_without_attendance_and_old_meeting_compatibility(self):
        project = self.create_project()
        root = f'/api/projects/{project}'
        self.action(project, 'template', {'slots': ['0|9', '0|9.5'], 'interval': 30})
        values = {'title': 'Meeting', 'date': config.START.isoformat()}
        self.action(project, 'meeting_save', {**values, 'start': 8.5, 'end': 9}, status=400)
        row = self.action(project, 'meeting_save', {**values, 'start': 9, 'end': 9.5})['meetings'][0]
        self.assertNotIn('attendance', row)
        store = projects.ProjectStore(project)
        old = store.read()
        old['meetings'][0]['attendance'] = {'owner': '참석'}
        store.write(old)
        self.assertNotIn('attendance', self.request(root + '/state')['meetings'][0])
        self.action(project, 'attendance', {'id': row['id'], 'status': '불참'}, status=400)
        updated = self.action(project, 'meeting_details', {'id': row['id'], 'title': 'Old record, edited'})
        self.assertEqual(updated['meetings'][0]['title'], 'Old record, edited')
    def test_mail_failure_does_not_grant_access(self):
        project = self.create_project()
        guest = self.login(GUEST)
        with patch.object(self.mailer, 'invite', side_effect=MailUnavailable):
            self.request(f'/api/projects/{project}/invite', {'email': GUEST}, status=502)
        self.request(f'/api/projects/{project}/state', status=404, cookie=guest)
        with patch.object(self.mailer, 'login_code', side_effect=MailUnavailable):
            self.request('/api/auth/code', {'email': OUTSIDER}, status=502)
        with self.accounts.connection() as db:
            self.assertIsNone(db.execute('SELECT 1 FROM challenges WHERE email=?', (OUTSIDER,)).fetchone())

    def test_legacy_schedule_merge_and_global_account_timetable(self):
        store = projects.ProjectStore('default')
        original = store.read()
        actor = original['members'][0]
        original['schedule_interval'] = 60
        original['templates'][actor] = ['0|9']
        original['overrides'][actor] = {f'{config.START}|9': False}
        store.write(original)
        upgraded = store.read()
        self.assertEqual(upgraded['templates'][actor], ['0|9', '0|9.25', '0|9.5', '0|9.75'])
        self.assertIs(upgraded['overrides'][actor][f'{config.START}|9.5'], False)
        self.assertEqual(upgraded['revision'], original['revision'] + 1)
        self.assertTrue(self.accounts.bind_legacy('default', OWNER, actor, True,
                          upgraded['templates'][actor], upgraded['overrides'][actor]))
        with self.assertRaises(ValueError):
            self.accounts.bind_legacy('default', GUEST, actor, False, [], {})
        project = self.create_project()
        identity = self.request(f'/api/projects/{project}')['actor']
        self.assertNotEqual(actor, identity)
        state = self.request(f'/api/projects/{project}/state')
        self.assertEqual(state['templates'][identity], ['0|9', '0|9.25', '0|9.5', '0|9.75'])
        before = self.request('/api/state')
        self.action(project, 'template', {'slots': ['0|9', '0|9.5', '0|10'], 'interval': 30})
        self.action(project, 'availability', {'slot': f'{config.START}|10', 'available': False})
        after = self.request('/api/state')
        self.assertGreater(after['revision'], before['revision'])
        self.assertEqual(after['templates'][actor], ['0|10', '0|10.25', '0|9', '0|9.25', '0|9.5', '0|9.75'])
        self.assertIs(after['overrides'][actor][f'{config.START}|10'], False)
        self.assertEqual(store.read(), upgraded)  # Legacy files still retain the original schedule.

    def test_atomic_quarter_hour_strokes_and_meeting_conflicts(self):
        project = self.create_project()
        root = f'/api/projects/{project}'
        person = self.request(root)['actor']
        day = config.START.isoformat()
        keys = [f'{day}|{h}' for h in (8, 8.25, 8.5, 8.75)]
        before = self.request(root + '/state')
        self.action(project, 'availability_batch', {'slots': [keys[0], f'{day}|8.1'], 'available': True}, status=400)
        self.assertEqual(self.request(root + '/state'), before)
        updated = self.action(project, 'availability_batch', {'slots': keys, 'available': True})
        self.assertEqual(updated['revision'], before['revision'] + 1)
        self.assertEqual(updated['overrides'][person], dict.fromkeys(keys, True))
        self.action(project, 'availability_batch', {'slots': [keys[2]], 'available': False})
        values = {'title': 'Quarter-hour meeting', 'date': day}
        self.action(project, 'meeting_save', {**values, 'start': '08:15', 'end': '08:45'}, status=400)
        self.action(project, 'meeting_save', {**values, 'start': '08:15', 'end': '08:30'})
        self.action(project, 'meeting_save', {**values, 'start': '08:15', 'end': '08:30'}, status=400)
        adjacent = self.action(project, 'meeting_save', {**values, 'start': '08:00', 'end': '08:15'})
        self.assertEqual([(m['start'], m['end']) for m in adjacent['meetings']], [(8.25, 8.5), (8, 8.25)])

    def test_ai_routes_stream_real_retry_events_without_leaking_provider_errors(self):
        project = self.create_project()
        endpoint = f'/api/projects/{project}/ai'
        before = self.request(f'/api/projects/{project}/state')
        payload = {'kind': 'assistant', 'input': {'text': 'Can you review the project?'}}
        reply = {'candidates': [{'content': {'parts': [{'text': 'Review the milestones.'}]}}]}

        def unavailable():
            return HTTPError('https://example.invalid', 503, 'secret-provider-error', {},
                             io.BytesIO(b'{"error":{"message":"secret-provider-error"}}'))

        with patch.multiple(config, MOCK=False, KEY='synthetic-key'), \
             patch('backend.gemini_client.time.sleep'), \
             patch.object(self.accounts, 'charge_ai', wraps=self.accounts.charge_ai) as charge, \
             patch('backend.gemini_client.urlopen') as provider, \
             self.assertLogs('backend.gemini_client', level='WARNING'):
            provider.side_effect = [unavailable(), io.BytesIO(json.dumps(reply).encode())]
            stream, headers = self.request(endpoint, payload, raw=True, with_headers=True,
                                           headers={'Accept': 'application/x-ndjson'})
            self.assertEqual(headers.get_content_type(), 'application/x-ndjson')
            events = [json.loads(line) for line in stream.splitlines()]
            self.assertEqual(events, [
                {'type': 'retry', 'attempt': 1},
                {'type': 'result', 'result': {'text': 'Review the milestones.'}, 'revision': before['revision']},
            ])
            charge.assert_called_once_with(OWNER)
            provider.side_effect = [unavailable() for _ in range(4)]
            stream = self.request(endpoint, payload, raw=True, headers={'Accept': 'application/x-ndjson'})
            self.assertNotIn(b'secret-provider-error', stream)
            events = [json.loads(line) for line in stream.splitlines()]
            self.assertEqual([event['type'] for event in events], ['retry', 'retry', 'retry', 'error'])
            self.assertEqual((events[-1]['status'], events[-1]['code']), (503, 'AI_BUSY'))
            provider.side_effect = [unavailable() for _ in range(4)]
            failure = self.request(endpoint, payload, status=503)
            self.assertEqual(failure['code'], 'AI_BUSY')
            self.assertNotIn('secret-provider-error', failure['error'])
        self.assertEqual(self.request(f'/api/projects/{project}/state'), before)

    def test_ai_disabled_and_app_rate_limit_are_safe_json(self):
        project = self.create_project()
        endpoint = f'/api/projects/{project}/ai'
        with patch.multiple(config, MOCK=False, KEY=''), self.assertLogs('backend.http', level='WARNING'):
            self.assertEqual(self.request(endpoint, {'kind': 'assistant'}, status=503)['code'], 'AI_CONFIG')
        from backend.accounts import RateLimited
        with patch.object(self.accounts, 'charge_ai', side_effect=RateLimited(12)):
            body, headers = self.request(endpoint, {'kind': 'assistant'}, status=429, with_headers=True)
            self.assertEqual(body['code'], 'AI_LIMIT')
            self.assertEqual(headers['Retry-After'], '12')

    def test_sample_report_and_mock_timetable(self):
        project_id = projects.HISNET_PROJECT['id']
        raw = projects.ProjectStore(project_id).read()
        self.accounts.bind_legacy(project_id, OWNER, raw['members'][0], True, [], {})
        self.cookie = self.login(OWNER)
        state = self.request(f'/api/projects/{project_id}/state')
        report = next(file for file in state['files'] if file['kind'] == 'file')
        pdf = self.request(f'/project/{project_id}/files/{report["id"]}', raw=True)
        self.assertTrue(pdf.startswith(b'%PDF'))
        self.assertEqual(pdf, (projects.ROOT / 'backend' / 'hisnet-final-report.pdf').read_bytes())
        response = self.request(f'/api/projects/{project_id}/ai', {'kind': 'schedule', 'image': {'mimeType': 'image/png', 'data': 'dGVzdA=='}})
        self.assertTrue(response['result']['events'])

    def test_task_submission_note_history_and_meeting_conflict(self):
        project = self.create_project()
        path = f'/api/projects/{project}'
        actor = self.request(path)['actor']
        task_data = {'name': 'Write report', 'person': actor, 'due': config.START.isoformat()}
        task = self.action(project, 'task_save', task_data)['tasks'][0]
        completed = self.action(project, 'task_status', {'id': task['id'], 'status': '완료'})['tasks'][0]
        self.assertTrue(completed['submitted_at'].endswith('+09:00'))
        self.assertEqual(completed['submitted_due'], config.START.isoformat())
        note = self.action(project, 'note_save', {
            'title': 'Test note', 'body': 'Original', 'date': config.START.isoformat(),
        })['notes'][0]
        updated = self.action(project, 'note_save', {**note, 'body': 'Reviewed'})
        self.assertEqual(updated['notes'][0]['original_body'], 'Original')
        self.action(project, 'template', {'slots': ['0|9', '0|9.5'], 'interval': 30})
        meeting = {'title': 'Test meeting', 'date': config.START.isoformat(), 'start': 9, 'end': 9.5}
        state = self.action(project, 'meeting_save', meeting)
        self.action(project, 'meeting_save', meeting, status=400)
        self.assertEqual(state, self.request(path + '/state'))
        adjacent = self.action(project, 'meeting_save', {**meeting, 'start': 9.5, 'end': 10})
        self.assertEqual(len(adjacent['meetings']), 2)

    def test_meeting_preview_and_task_confirmation_are_separate_and_idempotent(self):
        project = self.create_project()
        path = f'/api/projects/{project}'
        actor = self.request(path)['actor']
        note = self.action(project, 'note_save', {'title': 'Plan', 'body': 'Finish the report by 2026-12-10.'})['notes'][0]
        before = self.request(path + '/state')
        summary = self.request(path + '/ai', {'kind': 'meeting_summary', 'input': {'noteId': note['id']}})['result']
        self.assertEqual(summary['summary'], note['body'])
        self.assertEqual(summary['tasks'][0]['person'], '')
        self.assertEqual(self.request(path + '/state'), before)
        other = self.create_project('Unrelated project')
        self.request(f'/api/projects/{other}/ai', {'kind': 'meeting_summary', 'input': {'noteId': note['id']}}, status=404)
        clean = {'name': 'Edited report', 'description': 'Review the data', 'person': actor, 'due': '2026-12-10'}
        batch = {'noteId': note['id'], 'batchId': 'a' * 32, 'tasks': [clean, {**clean, 'person': 'outsider'}]}
        self.action(project, 'note_tasks_create', batch, status=400)
        self.assertEqual(self.request(path + '/state'), before)
        batch['tasks'][1] = {**clean, 'name': 'Unassigned follow-up', 'person': '', 'due': ''}
        accepted = self.action(project, 'note_tasks_create', batch)
        self.assertEqual(accepted['notes'], before['notes'])
        self.assertEqual([(t['name'], t['person'], t['status'], t['due']) for t in accepted['tasks']], [
            ('Edited report', actor, '할 일', '2026-12-10'), ('Unassigned follow-up', '', '할 일', ''),
        ])
        self.assertEqual(self.action(project, 'note_tasks_create', batch), accepted)
        self.action(project, 'assistant_apply', {'tasks': [clean]}, status=400)
        self.action(project, 'task_delete', {'id': accepted['tasks'][0]['id']})
        self.assertEqual(len(self.action(project, 'note_tasks_create', batch)['tasks']), 1)

    def test_chat_history_project_context_and_meeting_response_validation(self):
        project = self.create_project()
        path = f'/api/projects/{project}'
        actor = self.request(path)['actor']
        own = self.action(project, 'note_save', {'title': 'Public within this project', 'body': 'Agree on 2026년 12월 10일.'})['notes'][0]
        other = self.create_project('Another project')
        self.action(other, 'note_save', {'title': 'Isolation sentinel', 'body': 'Not in current context'})
        state = self.request(path + '/state')

        def reply(value):
            return io.BytesIO(json.dumps({'candidates': [{'content': {'parts': [{'text': value}]}}]}).encode())

        with patch.multiple(config, MOCK=False, KEY='synthetic-key'), patch('backend.gemini_client.urlopen') as provider:
            provider.side_effect = [reply('Natural follow-up answer')]
            chat = self.request(path + '/ai', {'kind': 'assistant', 'input': {'text': 'And what about it?', 'recent': [
                {'role': 'user', 'text': 'Tell me the plan'}, {'role': 'assistant', 'text': 'Here is the plan'},
            ]}})['result']
            self.assertEqual(chat, {'text': 'Natural follow-up answer'})
            request = json.loads(provider.call_args.args[0].data)
            self.assertNotIn('responseJsonSchema', request['generationConfig'])
            self.assertEqual([turn['role'] for turn in request['contents']], ['user', 'model', 'user'])
            self.assertIn('Public within this project', json.dumps(request))
            self.assertNotIn('Isolation sentinel', json.dumps(request))
            provider.side_effect = [reply(json.dumps({'summary': 'The plan', 'decisions': [], 'tasks': [
                {'name': 'Task A', 'description': 'Plan', 'person': actor, 'due': '2026-12-10'},
                {'name': 'Task B', 'description': '', 'person': 'Not a member', 'due': '2026-12-11'},
            ]}))]
            result = self.request(path + '/ai', {'kind': 'meeting_summary', 'input': {'noteId': own['id']}})['result']
            self.assertEqual([(t['person'], t['due']) for t in result['tasks']], [(actor, '2026-12-10'), ('', '')])
            provider.side_effect = [reply('invalid JSON')]
            with self.assertLogs('backend.ai', level='WARNING'):
                self.assertEqual(self.request(path + '/ai', {'kind': 'meeting_summary', 'input': {'noteId': own['id']}}, status=502)['code'], 'AI_FAILED')
        self.assertEqual(self.request(path + '/state'), state)

    def test_upload_and_delete_when_metadata_write_fails(self):
        project = self.create_project()
        state_url = f'/api/projects/{project}/state'
        upload = {'title': 'Attachment', 'kind': 'file', 'name': 'test.txt',
                  'content': base64.b64encode(b'fixture').decode()}
        store = projects.ProjectStore(project)
        with patch.object(projects.ProjectStore, 'write', side_effect=OSError('test metadata write failure')):
            with contextlib.redirect_stdout(io.StringIO()):
                self.action(project, 'file_add', upload, status=500)
        self.assertEqual(list(store.uploads.iterdir()), [])
        self.assertEqual(self.request(state_url)['files'], [])
        state = self.action(project, 'file_add', upload)
        file_id = state['files'][0]['id']
        file_url = f'/project/{project}/files/{file_id}'
        with patch.object(projects.ProjectStore, 'write', side_effect=OSError('test metadata write failure')):
            with contextlib.redirect_stdout(io.StringIO()):
                self.action(project, 'file_delete', {'id': file_id}, status=500)
        self.assertEqual(self.request(state_url), state)
        self.assertEqual(self.request(file_url, raw=True), b'fixture')
        self.assertEqual(self.action(project, 'file_delete', {'id': file_id})['files'], [])
        self.assertFalse((store.uploads / file_id).exists())
        self.request(file_url, status=404)

    def sample(self, cookie=True):
        return next((p for p in self.request('/api/projects', cookie=cookie)['projects'] if p.get('isSample')), None)

    def test_sample_copies_are_private_editable_and_recreatable(self):
        # Editing the existing HISNet project never changes the distribution template.
        hisnet = projects.ProjectStore(projects.HISNET_PROJECT['id'])
        live = hisnet.read()
        live['tasks'][0]['name'] = 'Live-only task change'
        hisnet.write(live)
        self.cookie = self.login(OWNER)
        sample = self.sample()
        guest = self.login(GUEST)
        other = self.sample(guest)
        self.assertNotEqual(other['id'], sample['id'])
        path = '/api/projects/' + sample['id']
        other_path = '/api/projects/' + other['id']
        metadata = self.request(path)
        self.assertEqual(metadata['email'], OWNER)
        self.assertEqual(metadata['actor'], '예시 팀원 A')
        self.assertEqual(self.request(other_path, cookie=guest)['email'], GUEST)
        self.request(path, status=404, cookie=guest)
        self.request(path, status=401, cookie=None)
        state = self.request(path + '/state')
        other_original = self.request(other_path + '/state', cookie=guest)
        self.assertEqual(len(state['tasks']), 12)
        self.assertEqual(len(state['notes']), 5)
        self.assertEqual(len(state['meetings']), 1)
        self.assertNotIn('Live-only task change', [t['name'] for t in state['tasks']])
        self.assertEqual(state['members'], ['예시 팀원 A', '예시 팀원 B'])
        self.assertTrue(all(state['templates'][actor] for actor in state['members']))
        self.assertIsNone(self.accounts.membership(sample['id'], OWNER))
        self.assertIsNone(self.accounts.membership(sample['id'], GUEST))
        self.request(path + '/state', status=404, cookie=guest)
        self.request(path + '/delete', {}, status=404, cookie=guest)
        self.request(path + '/invite', {'email': GUEST}, status=403)
        self.assertEqual(self.mailer.invites, [])

        report = next(f for f in state['files'] if f['kind'] == 'file')
        report_url = f'/project/{sample["id"]}/files/{report["id"]}'
        self.request(report_url, cookie=guest, status=404)
        self.assertTrue(self.request(report_url, raw=True).startswith(b'%PDF'))
        self.action(sample['id'], 'file_delete', {'id': report['id']})
        self.request(report_url, status=404)
        other_report = next(f for f in other_original['files'] if f['kind'] == 'file')
        self.assertTrue(self.request(f'/project/{other["id"]}/files/{other_report["id"]}', raw=True, cookie=guest).startswith(b'%PDF'))
        self.action(sample['id'], 'file_add', {
            'title': 'My sandbox file', 'kind': 'file', 'name': 'test.txt', 'content': 'dGVzdA==',
        })
        uploads = projects.DATA / 'samples' / sample['id'] / 'uploads'
        self.assertTrue(any(uploads.iterdir()))
        modified = self.request(path + '/update', {'name': 'My edits', 'description': 'Test'})
        self.assertEqual(modified['name'], 'My edits')
        self.assertEqual(self.request('/api/projects/sample', {}), modified)
        note = state['notes'][0]
        record = self.action(sample['id'], 'note_save', {**note, 'body': 'Private change'})['notes'][0]
        self.assertEqual(record['original_body'], note['body'])
        self.assertEqual(self.request(other_path + '/state', cookie=guest), other_original)
        self.assertEqual(hisnet.read(), live)

        self.request(path + '/delete', {})
        self.request(path, status=404)
        self.assertIsNone(self.sample())
        self.assertFalse(uploads.exists())
        # Sign-in again does not restore a deleted sample; only first verification provisions it.
        with patch('backend.accounts.time.time', return_value=time.time() + 61):
            self.cookie = self.login(OWNER)
            self.assertIsNone(self.sample())
        fresh = self.request('/api/projects/sample', {}, status=201)
        self.assertNotEqual(fresh['id'], sample['id'])
        self.assertEqual(fresh['name'], sample['name'])
        self.assertEqual(self.request(f'/api/projects/{fresh["id"]}/state')['notes'][0]['body'], note['body'])
        self.assertEqual(self.request(other_path + '/state', cookie=guest), other_original)

    def test_shared_course_schedule_is_not_used_by_sample(self):
        real = self.create_project()
        sample = self.sample()['id']
        root = '/api/projects/'
        real_actor = self.request(root + real)['actor']
        sample_actor = self.request(root + sample)['actor']
        demo = self.request(root + sample + '/state')
        self.action(real, 'template', {'slots': ['0|9'], 'interval': 30})
        self.assertEqual(self.request(root + sample + '/state'), demo)
        self.action(sample, 'template', {'slots': ['0|10'], 'interval': 30})
        self.action(sample, 'availability', {'slot': f'{config.START}|10', 'available': False})
        real_state = self.request(root + real + '/state')
        sample_state = self.request(root + sample + '/state')
        self.assertEqual(real_state['templates'][real_actor], ['0|9', '0|9.25'])
        self.assertEqual(real_state['overrides'][real_actor], {})
        self.assertEqual(sample_state['templates'][sample_actor], ['0|10', '0|10.25'])
        self.assertIs(sample_state['overrides'][sample_actor][f'{config.START}|10'], False)

    def test_real_project_management_is_owner_only_and_removal_preserves_data(self):
        real = self.create_project()
        sample = self.sample()
        api = f'/api/projects/{real}'
        invitee = self.login(GUEST)
        self.request(api + '/invite', {'email': GUEST})
        owner_card = next(p for p in self.request('/api/projects')['projects'] if p['id'] == real)
        guest_card = next(p for p in self.request('/api/projects', cookie=invitee)['projects'] if p['id'] == real)
        self.assertTrue(owner_card['canManage'])
        self.assertFalse(guest_card['canManage'])
        for operation in ('update', 'delete'):
            self.request(api + '/' + operation, {'name': 'Not authorized'}, status=403, cookie=invitee)
        updated = self.request(api + '/update', {'name': 'Renamed', 'description': 'Edited'})
        self.assertEqual(self.request(api, cookie=invitee)['name'], updated['name'])
        state_path = projects.ProjectStore(real).path
        original = state_path.read_bytes()
        self.request(api + '/delete', {})
        self.assertEqual(state_path.read_bytes(), original)
        for cookie in (self.cookie, invitee):
            self.request(api + '/state', status=404, cookie=cookie)
            self.assertNotIn(real, [p['id'] for p in self.request('/api/projects', cookie=cookie)['projects']])
        self.assertEqual(self.sample(), sample)

    def test_legacy_account_can_create_sample_on_demand(self):
        with self.accounts.connection(write=True) as db:
            db.execute('INSERT INTO users VALUES (?, ?)', (OWNER, 1))
        self.cookie = self.login(OWNER)
        self.assertIsNone(self.sample())
        self.assertTrue(self.request('/api/projects/sample', {}, status=201)['isSample'])
