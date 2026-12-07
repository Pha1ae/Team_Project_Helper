"""Verified-email accounts, login challenges, sessions and membership storage."""

import hashlib
import hmac
import ipaddress
import json
import os
import re
import secrets
import sqlite3
import time
import unicodedata
from contextlib import contextmanager
from dataclasses import dataclass, field
from urllib.parse import urlsplit

from .migrations import expand_schedule
from .sample_projects import insert_sample, owned_sample

OTP_SECONDS = 10 * 60
OTP_ATTEMPTS = 5
SESSION_SECONDS = 24 * 60 * 60
REMEMBER_SECONDS = 30 * 24 * 60 * 60
EMAIL = re.compile(r"[A-Za-z0-9_+%&!'~-]+(?:\.[A-Za-z0-9_+%&!'~-]+)*@(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+[A-Za-z]{2,63}")
SCHEMA = """
CREATE TABLE IF NOT EXISTS users (
    email TEXT PRIMARY KEY, created INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS profiles (
    email TEXT PRIMARY KEY REFERENCES users(email), display_name TEXT NOT NULL, revision INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
    token TEXT PRIMARY KEY, email TEXT NOT NULL REFERENCES users(email), expires INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS remembered_browsers (
    token TEXT PRIMARY KEY, email TEXT NOT NULL REFERENCES users(email), expires INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS remembered_expiry ON remembered_browsers(expires);
CREATE TABLE IF NOT EXISTS challenges (
    email TEXT PRIMARY KEY, nonce TEXT NOT NULL, digest TEXT NOT NULL,
    expires INTEGER NOT NULL, attempts INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS rate_events (bucket TEXT NOT NULL, at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS rate_bucket ON rate_events(bucket, at);
CREATE INDEX IF NOT EXISTS rate_time ON rate_events(at);
CREATE TABLE IF NOT EXISTS memberships (
    project TEXT NOT NULL, email TEXT NOT NULL, actor TEXT NOT NULL,
    owner INTEGER NOT NULL DEFAULT 0 CHECK (owner IN (0, 1)),
    PRIMARY KEY (project, email), UNIQUE (project, actor)
);
CREATE UNIQUE INDEX IF NOT EXISTS project_owner ON memberships(project) WHERE owner = 1;
CREATE INDEX IF NOT EXISTS membership_email ON memberships(email);
CREATE TABLE IF NOT EXISTS sample_projects (
    id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE REFERENCES users(email),
    name TEXT NOT NULL, description TEXT NOT NULL, created TEXT NOT NULL, state TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS timetables (
    email TEXT PRIMARY KEY, slots TEXT NOT NULL, overrides TEXT NOT NULL, revision INTEGER NOT NULL,
    schedule_interval INTEGER NOT NULL DEFAULT 15
);
"""


class RateLimited(Exception):
    def __init__(self, seconds):
        self.seconds = max(1, seconds)


def normalize_email(value):
    if not isinstance(value, str):
        raise ValueError("유효한 이메일 주소를 입력하세요.")
    value = value.strip()
    if len(value) > 254 or len(value.partition('@')[0]) > 64 or not EMAIL.fullmatch(value):
        raise ValueError("유효한 이메일 주소를 입력하세요.")
    return value.lower()


@dataclass(frozen=True)
class LoginGrant:
    session: str = field(repr=False)
    remembered: str = field(default='', repr=False)
    remaining: int = 0


@dataclass(frozen=True)
class AuthSettings:
    origin: str
    host: str
    secure: bool
    trust_cloudflare: bool
    secret: bytes = field(repr=False)
    trust_ngrok: bool = False

    @property
    def cookie_name(self):
        return '__Host-tph_session' if self.secure else 'tph_session'

    @property
    def remembered_cookie_name(self):
        return '__Host-tph_browser' if self.secure else 'tph_browser'

    @classmethod
    def from_env(cls, port):
        raw = os.environ.get('TPH_PUBLIC_ORIGIN', f'http://127.0.0.1:{port}').strip().rstrip('/')
        url = urlsplit(raw)
        if (url.scheme not in ('http', 'https') or not url.hostname or url.path or url.query
                or url.fragment or url.username is not None or any(c.isspace() for c in raw)):
            raise ValueError('TPH_PUBLIC_ORIGIN must be an origin such as https://projects.example.com.')
        if url.scheme == 'http' and url.hostname not in ('localhost', '127.0.0.1', '::1'):
            raise ValueError('HTTP is allowed only on loopback. Use an HTTPS TPH_PUBLIC_ORIGIN for a tunnel.')
        port = url.port
        default_port = 443 if url.scheme == 'https' else 80
        host = f'[{url.hostname}]' if ':' in url.hostname else url.hostname
        if port is not None and port != default_port:
            host += f':{port}'
        trust_cloudflare = os.environ.get('TPH_TRUST_CLOUDFLARE') == '1'
        trust_ngrok = os.environ.get('TPH_TRUST_NGROK') == '1'
        if trust_cloudflare and trust_ngrok:
            raise ValueError('Enable only one of TPH_TRUST_CLOUDFLARE and TPH_TRUST_NGROK.')
        if trust_cloudflare and url.scheme != 'https':
            raise ValueError('TPH_TRUST_CLOUDFLARE requires an HTTPS TPH_PUBLIC_ORIGIN.')
        if trust_ngrok and url.scheme != 'https':
            raise ValueError('TPH_TRUST_NGROK requires an HTTPS TPH_PUBLIC_ORIGIN.')
        secret = os.environ.get('TPH_AUTH_SECRET', '')
        if not re.fullmatch(r'[0-9a-fA-F]{64}', secret):
            raise ValueError('Set TPH_AUTH_SECRET to 64 random hex digits (see README).')
        return cls(f'{url.scheme}://{host}', host, url.scheme == 'https', trust_cloudflare,
                   bytes.fromhex(secret), trust_ngrok=trust_ngrok)

    def client_ip(self, peer, cloudflare_ip, forwarded_for=None):
        if not (self.trust_cloudflare or self.trust_ngrok) or not ipaddress.ip_address(peer).is_loopback:
            return peer
        if self.trust_ngrok:
            # ngrok appends the connecting client address; the earlier chain is untrusted.
            candidate = (forwarded_for or '').rpartition(',')[2].strip(' \t')
            if '%' in candidate:  # IPv6 zone IDs are not client IPs and would split rate buckets.
                return peer
            try:
                address = ipaddress.ip_address(candidate)
            except ValueError:
                return peer
            if isinstance(address, ipaddress.IPv6Address) and address.ipv4_mapped is not None:
                address = address.ipv4_mapped
            return str(address)
        if cloudflare_ip:
            try:
                return str(ipaddress.ip_address(cloudflare_ip))
            except ValueError:
                pass
        return peer


class Accounts:
    def __init__(self, path, secret):
        self.path = path
        self.secret = secret
        path.parent.mkdir(parents=True, exist_ok=True)
        with self.connection() as db:
            db.execute('PRAGMA journal_mode=WAL')
            db.executescript(SCHEMA)
        with self.connection(write=True) as db:
            if 'schedule_interval' not in {row['name'] for row in db.execute('PRAGMA table_info(timetables)')}:
                db.execute('ALTER TABLE timetables ADD COLUMN schedule_interval INTEGER NOT NULL DEFAULT 30')
            for row in db.execute('SELECT * FROM timetables WHERE schedule_interval <> 15').fetchall():
                slots = expand_schedule(json.loads(row['slots']), row['schedule_interval'])
                overrides = expand_schedule(json.loads(row['overrides']), row['schedule_interval'])
                db.execute('UPDATE timetables SET slots=?, overrides=?, revision=revision+1, schedule_interval=15 WHERE email=?',
                           (json.dumps(slots), json.dumps(overrides), row['email']))

    @contextmanager
    def connection(self, write=False):
        db = sqlite3.connect(self.path, timeout=5)
        db.row_factory = sqlite3.Row
        try:
            db.execute('PRAGMA foreign_keys=ON')
            if write:
                db.execute('BEGIN IMMEDIATE')
            with db:
                yield db
        finally:
            db.close()

    def digest(self, value):
        return hmac.new(self.secret, value.encode(), hashlib.sha256).hexdigest()

    @staticmethod
    def token_hash(token):
        return hashlib.sha256(token.encode()).hexdigest()

    def charge(self, db, rules, now):
        # Database-backed limits survive a restart and serialize checks with inserts.
        db.execute('DELETE FROM rate_events WHERE at <= ?', (now - 3600,))
        buckets = []
        for name, subject, limit, window in rules:
            bucket = self.digest(f'rate:{name}:{subject}')
            count, oldest = db.execute(
                'SELECT count(*), min(at) FROM rate_events WHERE bucket=? AND at>?', (bucket, now - window),
            ).fetchone()
            if count >= limit:
                raise RateLimited(oldest + window - now)
            buckets.append((bucket, now))
        db.executemany('INSERT INTO rate_events(bucket,at) VALUES (?,?)', buckets)

    def issue_code(self, email, ip):
        now = int(time.time())
        nonce = secrets.token_hex(16)
        code = f'{secrets.randbelow(1_000_000):06d}'
        with self.connection(write=True) as db:
            self.charge(db, [
                ('mail-global', '', 80, 3600), ('send-ip', ip, 15, 3600),
                ('send-email', email, 5, 3600), ('resend', email, 1, 60),
            ], now)
            db.execute('DELETE FROM challenges WHERE expires <= ?', (now,))
            db.execute('INSERT OR REPLACE INTO challenges VALUES (?,?,?,?,?)', (
                email, nonce, self.digest(f'otp:{email}:{nonce}:{code}'), now + OTP_SECONDS, OTP_ATTEMPTS,
            ))
        return code, nonce

    def discard_code(self, email, nonce):
        with self.connection(write=True) as db:
            db.execute('DELETE FROM challenges WHERE email=? AND nonce=?', (email, nonce))

    def verify(self, email, code, ip, previous_token=None, *, remember=False, browser=None):
        now = int(time.time())
        with self.connection(write=True) as db:
            self.charge(db, [('verify-ip', ip, 40, 900), ('verify-email', email, 15, 900)], now)
            item = db.execute('SELECT * FROM challenges WHERE email=?', (email,)).fetchone()
            if not item or item['expires'] <= now or not item['attempts']:
                return None
            valid = (isinstance(code, str) and re.fullmatch(r'[0-9]{6}', code)
                     and hmac.compare_digest(item['digest'], self.digest(f"otp:{email}:{item['nonce']}:{code}")))
            if not valid:
                db.execute('UPDATE challenges SET attempts=attempts-1 WHERE email=?', (email,))
                return None
            db.execute('DELETE FROM challenges WHERE email=?', (email,))
            if db.execute('INSERT OR IGNORE INTO users VALUES (?,?)', (email, now)).rowcount:
                insert_sample(db, email)
            session = self.new_session(db, email, now, previous_token)
            db.execute('DELETE FROM remembered_browsers WHERE expires<=?', (now,))
            if browser:
                db.execute('DELETE FROM remembered_browsers WHERE token=?', (self.token_hash(browser),))
            if remember:
                return self.remember_browser(db, email, session, now + REMEMBER_SECONDS, now)
            return LoginGrant(session)

    def new_session(self, db, email, now, previous_token):
        db.execute('DELETE FROM sessions WHERE expires<=?', (now,))
        if previous_token:
            db.execute('DELETE FROM sessions WHERE token=?', (self.token_hash(previous_token),))
        token = secrets.token_urlsafe(32)
        db.execute('INSERT INTO sessions VALUES (?,?,?)', (self.token_hash(token), email, now + SESSION_SECONDS))
        return token

    def remember_browser(self, db, email, session, expires, now):
        token = secrets.token_urlsafe(32)
        db.execute('INSERT INTO remembered_browsers VALUES (?,?,?)', (self.token_hash(token), email, expires))
        return LoginGrant(session, token, expires - now)

    def resume_browser(self, email, browser, ip, previous_token=None):
        if not browser:
            return None
        now = int(time.time())
        browser_hash = self.token_hash(browser)
        with self.connection(write=True) as db:
            row = db.execute('SELECT expires FROM remembered_browsers WHERE token=? AND email=? AND expires>?',
                             (browser_hash, email, now)).fetchone()
            if not row:
                return None
            self.charge(db, [('resume-email', email, 20, 900), ('resume-ip', ip, 40, 900)], now)
            # Rotate a used browser credential without renewing the original 30-day window.
            db.execute('DELETE FROM remembered_browsers WHERE token=?', (browser_hash,))
            session = self.new_session(db, email, now, previous_token)
            return self.remember_browser(db, email, session, row['expires'], now)

    def session_user(self, token):
        if not token:
            return None
        with self.connection() as db:
            row = db.execute('SELECT email FROM sessions WHERE token=? AND expires>?', (
                self.token_hash(token), int(time.time()),
            )).fetchone()
        return row['email'] if row else None

    def logout(self, token, browser=None):
        if token or browser:
            with self.connection(write=True) as db:
                if token:
                    db.execute('DELETE FROM sessions WHERE token=?', (self.token_hash(token),))
                if browser:
                    db.execute('DELETE FROM remembered_browsers WHERE token=?', (self.token_hash(browser),))

    def membership(self, project, email):
        with self.connection() as db:
            return db.execute('SELECT actor, owner FROM memberships WHERE project=? AND email=?', (project, email)).fetchone()

    def joined_projects(self, email):
        with self.connection() as db:
            return {row['project']: bool(row['owner']) for row in db.execute(
                'SELECT project, owner FROM memberships WHERE email=?', (email,),
            )}

    def display_name(self, email):
        with self.connection() as db:
            row = db.execute('SELECT display_name FROM profiles WHERE email=?', (email,)).fetchone()
            return row['display_name'] if row else ''

    def save_display_name(self, email, value):
        if not isinstance(value, str):
            raise ValueError('표시 이름은 1~40자로 입력하세요.')
        value = unicodedata.normalize('NFC', value.strip())
        if not 1 <= len(value) <= 40 or any(unicodedata.category(c) in ('Cc', 'Cs') for c in value):
            raise ValueError('표시 이름은 1~40자로 입력하세요.')
        with self.connection(write=True) as db:
            self.charge(db, [('profile-update', email, 20, 3600)], int(time.time()))
            db.execute('''INSERT INTO profiles VALUES (?,?,1) ON CONFLICT(email) DO UPDATE SET
                display_name=excluded.display_name, revision=profiles.revision+1
                WHERE profiles.display_name<>excluded.display_name''', (email, value))
        return value

    def roster(self, project):
        with self.connection() as db:
            return db.execute('''SELECT m.actor, t.slots, t.overrides, t.revision, p.display_name, p.revision AS profile_revision
                FROM memberships m JOIN users u ON u.email=m.email
                LEFT JOIN timetables t ON t.email=m.email LEFT JOIN profiles p ON p.email=m.email
                WHERE m.project=? ORDER BY m.rowid''', (project,)).fetchall()

    def save_timetable(self, email, slots, overrides):
        with self.connection(write=True) as db:
            db.execute('''INSERT INTO timetables (email, slots, overrides, revision, schedule_interval) VALUES (?,?,?,1,15) ON CONFLICT(email) DO UPDATE SET
                slots=excluded.slots, overrides=excluded.overrides, revision=timetables.revision+1, schedule_interval=15''',
                (email, json.dumps(slots), json.dumps(overrides)))

    def add_member(self, project, email, reserved, owner=False):
        with self.connection(write=True) as db:
            if db.execute('SELECT 1 FROM memberships WHERE project=? AND email=?', (project, email)).fetchone():
                return
            used = set(reserved) | {r['actor'] for r in db.execute('SELECT actor FROM memberships WHERE project=?', (project,))}
            base = email.split('@', 1)[0]
            actor = base
            i = 2
            while actor in used:
                actor = f'{base} ({i})'
                i += 1
            db.execute('INSERT INTO memberships VALUES (?,?,?,?)', (project, email, actor, int(owner)))

    def bind_legacy(self, project, email, actor, owner, slots, overrides):
        with self.connection(write=True) as db:
            existing = db.execute('SELECT actor FROM memberships WHERE project=? AND email=?', (project, email)).fetchone()
            if existing and existing['actor'] != actor:
                raise ValueError('This email is already bound to a different identity in this project.')
            try:
                if existing:
                    if owner:
                        db.execute('UPDATE memberships SET owner=1 WHERE project=? AND email=?', (project, email))
                else:
                    db.execute('INSERT INTO memberships VALUES (?,?,?,?)', (project, email, actor, int(owner)))
            except sqlite3.IntegrityError as error:
                raise ValueError('The member identity or project owner is already bound to another email.') from error
            if slots or overrides:
                return bool(db.execute('INSERT OR IGNORE INTO timetables (email, slots, overrides, revision, schedule_interval) VALUES (?,?,?,1,15)', (
                    email, json.dumps(slots), json.dumps(overrides),
                )).rowcount)
            return False

    def charge_invite(self, sender, recipient):
        with self.connection(write=True) as db:
            self.charge(db, [('mail-global', '', 80, 3600), ('invite-sender', sender, 10, 3600),
                             ('invite-recipient', recipient, 5, 3600)], int(time.time()))

    def charge_ai(self, email):
        with self.connection(write=True) as db:
            self.charge(db, [('ai-account', email, 25, 3600), ('ai-global', '', 120, 3600)], int(time.time()))

    def charge_create(self, email):
        with self.connection(write=True) as db:
            self.charge(db, [('create-account', email, 10, 3600), ('create-global', '', 100, 3600)], int(time.time()))

    def charge_action(self, email, op):
        rules = [('mutate-account', email, 180, 60)]
        if op == 'file_add':
            rules.append(('resource-account', email, 15, 3600))
        with self.connection(write=True) as db:
            self.charge(db, rules, int(time.time()))

    def sample(self, email):
        with self.connection() as db:
            return owned_sample(db, email)

    def create_sample(self, email):
        with self.connection(write=True) as db:
            sample = owned_sample(db, email)
            if sample:
                return sample, False
            self.charge(db, [('sample-creates', email, 10, 3600)], int(time.time()))
            return insert_sample(db, email), True
