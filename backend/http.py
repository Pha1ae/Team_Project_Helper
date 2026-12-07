"""HTTP routing, same-origin policy, and project authorization."""

import ipaddress
import json
import mimetypes
import re
import logging
import threading
from dataclasses import dataclass
from http.cookies import CookieError, SimpleCookie
from http.server import BaseHTTPRequestHandler
from urllib.parse import quote, urlsplit

from . import config
from .accounts import OTP_SECONDS, SESSION_SECONDS, RateLimited, normalize_email
from .ai import gemini
from .domain import today
from .gemini_client import GeminiError
from .mailer import MailUnavailable
from .projects import BUILT_IN_IDS, ProjectStore, create_project, find_project, list_projects, manage_project
from .sample_projects import SAMPLE_ACTOR, SampleStore
from .store import LOCK
from .workspace import mutate, snapshot

LOG = logging.getLogger(__name__)
AI_SLOTS = threading.BoundedSemaphore(8)  # Leave most HTTP workers available for project work.
AI_EVENTS = 'application/x-ndjson'

PROJECT_ID = r'default|[a-f0-9]{32}'
PROJECT_PAGE = re.compile(rf'/project/({PROJECT_ID})/?')
PROJECT_API = re.compile(rf'/api/projects/({PROJECT_ID})(?:/(state|action|ai|invite|update|delete))?')
PROJECT_FILE = re.compile(rf'/project/({PROJECT_ID})/files/([a-f0-9]{{32}})')
DEFAULT_FILE = re.compile(r'/files/([a-f0-9]{32})')
STATIC_FILES = {
    '/login': 'login.html',
    '/style.css': 'style.css',
    **{
        '/' + path.relative_to(config.WEB_ROOT).as_posix(): path.relative_to(config.WEB_ROOT).as_posix()
        for folder, pattern in (('js', '*.js'), ('styles', '*.css'))
        for path in (config.WEB_ROOT / folder).rglob(pattern)
    },
}
CSP = ("default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; "
       "img-src 'self' data:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'")


@dataclass(frozen=True)
class ProjectAccess:
    info: dict
    store: ProjectStore
    actor: str
    owner: bool

    @property
    def sample(self):
        return isinstance(self.store, SampleStore)


class Handler(BaseHTTPRequestHandler):
    def setup(self):
        super().setup()
        self.connection.settimeout(15)

    def send_headers(self, status, content_type, length=None, extra=None):
        self.send_response(status)
        self.send_header('Content-Type', content_type)
        if length is not None:
            self.send_header('Content-Length', str(length))
        self.send_header('Cache-Control', 'no-store')
        self.send_header('X-Content-Type-Options', 'nosniff')
        self.send_header('Referrer-Policy', 'no-referrer')
        self.send_header('Content-Security-Policy', CSP)
        if self.server.settings.secure:
            self.send_header('Strict-Transport-Security', 'max-age=31536000')
        for key, value in (extra or {}).items():
            for header in value if isinstance(value, tuple) else (value,):
                self.send_header(key, header)
        self.end_headers()

    def send(self, status, body, content_type, extra=None):
        self.send_headers(status, content_type, len(body), extra)
        if body:
            self.wfile.write(body)

    def reply(self, status, result, extra=None):
        body = json.dumps(result, ensure_ascii=False).encode()
        self.send(status, body, 'application/json; charset=utf-8', extra)

    def missing(self):
        return self.reply(404, {'error': '프로젝트 또는 항목을 찾을 수 없습니다.'})

    def unauthorized(self):
        return self.reply(401, {'error': '로그인이 필요합니다.'})

    def redirect(self, path):
        self.send(303, b'', 'text/plain', {'Location': path})

    def serve_static(self, relative):
        content_type = 'text/javascript' if relative.endswith('.js') else mimetypes.guess_type(relative)[0]
        return self.send(200, (config.WEB_ROOT / relative).read_bytes(), content_type + '; charset=utf-8')

    @property
    def accounts(self):
        return self.server.accounts

    def cookie_token(self, name=None):
        try:
            cookie = SimpleCookie(self.headers.get('Cookie', ''))
        except CookieError:
            return None
        entry = cookie.get(name or self.server.settings.cookie_name)
        return entry.value if entry and re.fullmatch(r'[A-Za-z0-9_-]{43}', entry.value) else None

    def auth_cookie(self, name, token='', seconds=0):
        return (f'{name}={token}; Path=/; Max-Age={seconds}; HttpOnly; SameSite=Lax'
                + ('; Secure' if self.server.settings.secure else ''))

    def signed_in(self, grant):
        settings = self.server.settings
        return self.reply(200, {'ok': True, 'signedIn': True}, {'Set-Cookie': (
            self.auth_cookie(settings.cookie_name, grant.session, SESSION_SECONDS),
            self.auth_cookie(settings.remembered_cookie_name, grant.remembered, grant.remaining),
        )})

    def client_ip(self):
        settings = self.server.settings
        peer = self.client_address[0]
        # Repeated list-valued header fields form one ordered list. Only the final
        # field can contain its final value; never select an earlier field.
        forwarded = []
        if settings.trust_ngrok and ipaddress.ip_address(peer).is_loopback:
            forwarded = self.headers.get_all('X-Forwarded-For', [])
        return settings.client_ip(peer, self.headers.get('CF-Connecting-IP'),
                                  forwarded[-1] if forwarded else None)

    def valid_host(self):
        host = self.headers.get_all('Host', [])
        return len(host) == 1 and host[0].lower() == self.server.settings.host.lower()

    def sample_for_id(self, project_id, user):
        sample = self.accounts.sample(user)
        return sample if sample and sample['id'] == project_id else None

    def project_access(self, project_id, user):
        sample = self.sample_for_id(project_id, user)
        if sample:
            return ProjectAccess(sample, SampleStore(project_id, self.accounts), SAMPLE_ACTOR, True)
        membership = self.accounts.membership(project_id, user)
        info = find_project(project_id) if membership else None
        if info:
            return ProjectAccess(info, ProjectStore(project_id), membership['actor'], bool(membership['owner']))
        return None

    def download(self, project_id, file_id, user):
        with LOCK:
            access = self.project_access(project_id, user)
            if not access:
                return self.missing()
            state = access.store.read()
            entry = next((f for f in state['files'] if f['id'] == file_id and f['kind'] == 'file'), None)
            if not entry:
                entry = next((f for note in state['notes'] for f in note.get('attachments', []) if f['id'] == file_id), None)
            if not entry:
                return self.missing()
            target = access.store.file_path(entry)
            if not target.is_file():
                return self.missing()
            content = target.read_bytes()
        return self.send(200, content, 'application/octet-stream', {
            'Content-Disposition': "attachment; filename*=UTF-8''" + quote(entry['name'], safe=''),
        })

    def do_GET(self):
        try:
            if not self.valid_host():
                return self.reply(421, {'error': 'Unexpected host'})
            return self.get_route(urlsplit(self.path).path)
        except (ConnectionError, TimeoutError):
            self.close_connection = True
        except Exception as error:
            print(f'GET failed ({type(error).__name__})', flush=True)
            return self.reply(500, {'error': '서버 오류'})

    def get_route(self, path):
        if path in STATIC_FILES:
            return self.serve_static(STATIC_FILES[path])
        user = self.accounts.session_user(self.cookie_token())
        if path in ('/', '/index.html'):
            return self.serve_static('home.html') if user else self.redirect('/login')
        if match := PROJECT_PAGE.fullmatch(path):
            if not user:
                return self.redirect('/login?project=' + match[1])
            with LOCK:
                permitted = self.project_access(match[1], user)
            return self.serve_static('index.html') if permitted else self.missing()
        if not user:
            return self.unauthorized() if path.startswith(('/api/', '/files/')) or PROJECT_FILE.fullmatch(path) else self.missing()
        if path == '/api/profile':
            return self.reply(200, {'displayName': self.accounts.display_name(user)})
        if path == '/api/status':
            return self.reply(200, {
                'configured': bool(config.KEY) or config.MOCK, 'mock': config.MOCK,
                'model': config.MODEL, 'today': today().isoformat(),
            })
        if path == '/api/projects':
            with LOCK:
                joined = self.accounts.joined_projects(user)
                visible = [
                    {**p, 'canManage': joined[p['id']] and p['id'] not in BUILT_IN_IDS}
                    for p in list_projects() if p['id'] in joined
                ]
                if sample := self.accounts.sample(user):
                    visible.insert(0, sample)
            return self.reply(200, {'projects': visible, 'email': user})
        if match := PROJECT_FILE.fullmatch(path):
            return self.download(*match.groups(), user)
        if match := DEFAULT_FILE.fullmatch(path):
            return self.download('default', match[1], user)
        if path == '/api/state':
            path = '/api/projects/default/state'
        if match := PROJECT_API.fullmatch(path):
            project_id, operation = match.groups()
            with LOCK:
                access = self.project_access(project_id, user)
                if not access or operation not in (None, 'state'):
                    return self.missing()
                if operation is None:
                    result = {**access.info, 'actor': access.actor, 'isOwner': access.owner, 'email': user}
                else:
                    result = snapshot(project_id, access.store.read(), self.accounts, sample=access.sample)
            return self.reply(200, result)
        return self.missing()

    def do_POST(self):
        try:
            if not self.valid_host():
                return self.reply(421, {'error': 'Unexpected host'})
            if self.headers.get_all('Origin', []) != [self.server.settings.origin]:
                return self.reply(403, {'error': 'Invalid origin'})
            if self.headers.get_content_type() != 'application/json':
                return self.reply(415, {'error': 'JSON required'})
            path = urlsplit(self.path).path
            if path in ('/api/action', '/api/ai'):
                path = '/api/projects/default/' + path.rsplit('/', 1)[1]
            auth = path in ('/api/auth/code', '/api/auth/verify', '/api/auth/logout')
            token = self.cookie_token()
            user = None if auth else self.accounts.session_user(token)
            if not auth and not user:
                return self.unauthorized()
            match = PROJECT_API.fullmatch(path)
            creating = path in ('/api/projects', '/api/projects/sample')
            profile = path == '/api/profile'
            if not (auth or creating or profile or (match and match[2] in ('action', 'ai', 'invite', 'update', 'delete'))):
                return self.missing()
            if match and not (self.sample_for_id(match[1], user) or self.accounts.membership(match[1], user)):
                return self.missing()
            length = self.headers.get_all('Content-Length', [])
            if len(length) != 1 or not re.fullmatch(r'[0-9]{1,9}', length[0]):
                return self.reply(400, {'error': 'Invalid content length'})
            size = int(length[0])
            limit = 15 * 1024 * 1024 if match and match[2] in ('action', 'ai') else 8192
            if not 0 < size <= limit:
                return self.reply(413, {'error': '요청 크기 초과'})
            payload = json.loads(self.rfile.read(size))
            if not isinstance(payload, dict):
                raise ValueError('올바른 JSON 객체가 필요합니다.')
            if profile:
                return self.reply(200, {'displayName': self.accounts.save_display_name(user, payload.get('displayName'))})
            if auth:
                return self.auth_route(path, token, payload)
            if path == '/api/projects/sample':
                with LOCK:
                    info, created = self.accounts.create_sample(user)
                return self.reply(201 if created else 200, info)
            if creating:
                with LOCK:
                    self.accounts.charge_create(user)
                    info = create_project(payload)
                    self.accounts.add_member(info['id'], user, (), owner=True)
                return self.reply(201, {**info, 'canManage': True})
            return self.project_post(*match.groups(), user, payload)
        except RateLimited as error:
            return self.reply(429, {'error': '요청이 너무 많습니다. 잠시 뒤 다시 시도하세요.'},
                              {'Retry-After': str(error.seconds)})
        except MailUnavailable:
            return self.reply(502, {'error': '이메일을 보낼 수 없습니다. 잠시 뒤 다시 시도하세요.'})
        except (ValueError, KeyError, TypeError, IndexError, AttributeError) as error:
            return self.reply(400, {'error': str(error)[:1500]})
        except (ConnectionError, TimeoutError):
            self.close_connection = True
        except Exception as error:
            print(f'POST failed ({type(error).__name__})', flush=True)
            return self.reply(500, {'error': '서버 오류'})

    def auth_route(self, path, token, payload):
        settings = self.server.settings
        browser = self.cookie_token(settings.remembered_cookie_name)
        if path == '/api/auth/logout':
            keep = payload.get('keepRemembered') is True
            self.accounts.logout(token, None if keep else browser)
            cookies = (self.auth_cookie(settings.cookie_name),)
            if not keep:
                cookies += (self.auth_cookie(settings.remembered_cookie_name),)
            return self.reply(200, {'ok': True}, {'Set-Cookie': cookies})
        email = normalize_email(payload.get('email'))
        ip = self.client_ip()
        if path == '/api/auth/code':
            if browser and payload.get('forceCode') is not True:
                grant = self.accounts.resume_browser(email, browser, ip, token)
                if grant:
                    return self.signed_in(grant)
            code, nonce = self.accounts.issue_code(email, ip)
            try:
                self.server.mailer.login_code(email, code)
            except MailUnavailable:
                self.accounts.discard_code(email, nonce)
                raise
            return self.reply(200, {'ok': True, 'signedIn': False, 'expiresIn': OTP_SECONDS})
        with LOCK:
            grant = self.accounts.verify(email, payload.get('code'), ip, token,
                                         remember=payload.get('remember') is True, browser=browser)
        if not grant:
            return self.reply(400, {'error': '코드가 잘못되었거나 만료되었습니다.'})
        return self.signed_in(grant)

    def project_post(self, project_id, operation, user, payload):
        with LOCK:
            access = self.project_access(project_id, user)
            if not access:
                return self.missing()
            if operation in ('delete', 'update'):
                if not access.owner or project_id in BUILT_IN_IDS:
                    return self.reply(403, {'error': '이 프로젝트를 관리할 권한이 없습니다.'})
                self.accounts.charge_action(user, operation)
                if access.sample:
                    if operation == 'update':
                        return self.reply(200, access.store.edit(user, payload))
                    access.store.delete(user)
                elif operation == 'update':
                    return self.reply(200, {**manage_project(project_id, payload), 'canManage': True})
                else:
                    manage_project(project_id)
                return self.reply(200, {'ok': True})
            if operation == 'invite':
                if access.sample:
                    return self.reply(403, {'error': '예시 프로젝트에는 팀원을 초대할 수 없습니다.'})
                if not access.owner:
                    return self.reply(403, {'error': '프로젝트 소유자만 초대할 수 있습니다.'})
            raw = access.store.read()
            if operation == 'invite':
                recipient = normalize_email(payload.get('email'))
                self.accounts.charge_invite(user, recipient)
            elif operation == 'action':
                self.accounts.charge_action(user, payload.get('op'))
                result = mutate(access.store, raw, self.accounts, user, access.actor, payload, sample=access.sample)
            else:
                state = snapshot(project_id, raw, self.accounts, sample=access.sample)
        if operation == 'invite':
            url = f'{self.server.settings.origin}/project/{project_id}'
            self.server.mailer.invite(recipient, access.info['name'], url)
            with LOCK:
                self.accounts.add_member(project_id, recipient, raw['members'])
            return self.reply(200, {'ok': True})
        if operation == 'action':
            return self.reply(200, result)
        return self.respond_ai(user, payload, {**state, 'projectName': access.info['name']})

    def respond_ai(self, user, payload, state):
        wants_events = AI_EVENTS in self.headers.get('Accept', '').lower()
        streaming = False

        def event(kind, **fields):
            self.wfile.write(json.dumps({'type': kind, **fields}, ensure_ascii=False).encode() + b'\n')
            self.wfile.flush()

        def on_retry(attempt):
            nonlocal streaming
            if not streaming:
                # Preserve the existing JSON response/status until a retry is actually needed.
                self.close_connection = True
                self.send_headers(200, AI_EVENTS + '; charset=utf-8', extra={'Connection': 'close', 'X-Accel-Buffering': 'no'})
                streaming = True
            event('retry', attempt=attempt)

        try:
            if not config.KEY and not config.MOCK:
                LOG.warning('Gemini API key not configured')
                raise GeminiError('AI_CONFIG')
            if not AI_SLOTS.acquire(blocking=False):
                raise GeminiError('AI_BUSY', retry_after=5)
            try:
                self.accounts.charge_ai(user)  # Count a user request, not its upstream attempts.
                result = gemini(payload, state, on_retry=on_retry if wants_events else None)
            finally:
                AI_SLOTS.release()
        except RateLimited as error:
            return self.ai_error(GeminiError('AI_LIMIT', retry_after=error.seconds))
        except GeminiError as error:
            if streaming:
                return event('error', status=error.status, **error.body())
            return self.ai_error(error)
        except (ConnectionError, TimeoutError):
            raise
        except Exception as error:
            LOG.warning('Gemini handler failed (%s)', type(error).__name__)
            failure = GeminiError('AI_FAILED')
            if streaming:
                return event('error', status=failure.status, **failure.body())
            return self.ai_error(failure)
        body = {'result': result, 'revision': state['revision']}
        if streaming:
            return event('result', **body)
        return self.reply(200, body)

    def ai_error(self, error):
        extra = {'Retry-After': str(error.retry_after)} if error.retry_after is not None else None
        return self.reply(error.status, error.body(), extra)
