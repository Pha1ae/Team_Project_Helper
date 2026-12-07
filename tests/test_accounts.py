"""Expiry, OTP attempt limits, and trusted proxy configuration."""

import os
import sqlite3
import tempfile
import unittest
from dataclasses import replace
from pathlib import Path
from unittest.mock import patch

from backend.accounts import Accounts, AuthSettings, OTP_SECONDS, REMEMBER_SECONDS, SESSION_SECONDS


class AccountTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.accounts = Accounts(Path(tmp.name) / 'db.sqlite3', b'x' * 32)
        self.email = 'user@example.com'

    def test_legacy_database_gets_profiles_without_changing_existing_user(self):
        path = self.accounts.path.with_name('old.sqlite3')
        db = sqlite3.connect(path)
        try:
            with db:
                db.execute('CREATE TABLE users (email TEXT PRIMARY KEY, created INTEGER NOT NULL)')
                db.execute('INSERT INTO users VALUES (?, ?)', (self.email, 123))
        finally:
            db.close()
        accounts = Accounts(path, b'x' * 32)
        self.assertEqual(accounts.display_name(self.email), '')
        self.assertEqual(accounts.save_display_name(self.email, 'Team Lead'), 'Team Lead')
        self.assertEqual(Accounts(path, b'x' * 32).display_name(self.email), 'Team Lead')
        with accounts.connection() as db:
            self.assertEqual(db.execute('SELECT created FROM users WHERE email=?', (self.email,)).fetchone()[0], 123)

    def test_legacy_shared_timetable_migrates_once_and_preserves_false(self):
        path = self.accounts.path.with_name('shared-old.sqlite3')
        db = sqlite3.connect(path)
        try:
            with db:
                db.execute('CREATE TABLE timetables (email TEXT PRIMARY KEY, slots TEXT, overrides TEXT, revision INTEGER)')
                db.execute('INSERT INTO timetables VALUES (?, ?, ?, ?)', (self.email, '["0|9.5"]', '{"2026-08-31|9.5":false}', 4))
        finally:
            db.close()
        for _ in range(2):
            reopened = Accounts(path, b'x' * 32)
            with reopened.connection() as db:
                row = db.execute('SELECT * FROM timetables').fetchone()
                self.assertEqual((row['schedule_interval'], row['revision']), (15, 5))
                self.assertIn('0|9.75', row['slots'])
                self.assertIn('"2026-08-31|9.75": false', row['overrides'])

    def test_expiry_and_rate_limits(self):
        with patch('backend.accounts.time.time', return_value=100_000):
            code, _ = self.accounts.issue_code(self.email, '127.0.0.1')
        with patch('backend.accounts.time.time', return_value=100_000 + OTP_SECONDS):
            self.assertIsNone(self.accounts.verify(self.email, code, '127.0.0.1'))
            new_code, _ = self.accounts.issue_code(self.email, '127.0.0.1')
            invalid = '000000' if new_code != '000000' else '999999'
            for _ in range(5):
                self.assertIsNone(self.accounts.verify(self.email, invalid, '127.0.0.1'))
            self.assertIsNone(self.accounts.verify(self.email, new_code, '127.0.0.1'))
        now = 100_000 + OTP_SECONDS + 61
        with patch('backend.accounts.time.time', return_value=now):
            code, _ = self.accounts.issue_code(self.email, '127.0.0.1')
            token = self.accounts.verify(self.email, code, '127.0.0.1').session
            self.assertEqual(self.accounts.session_user(token), self.email)
        with patch('backend.accounts.time.time', return_value=now + SESSION_SECONDS):
            self.assertIsNone(self.accounts.session_user(token))

    def test_remembered_browser_does_not_outlive_otp_verification_window(self):
        now = 100_000
        with patch('backend.accounts.time.time', return_value=now):
            code, _ = self.accounts.issue_code(self.email, '127.0.0.1')
            grant = self.accounts.verify(self.email, code, '127.0.0.1', remember=True)
        with patch('backend.accounts.time.time', return_value=now + REMEMBER_SECONDS):
            self.assertIsNone(self.accounts.resume_browser(self.email, grant.remembered, '127.0.0.1'))

    def test_only_configured_loopback_tunnel_can_supply_client_ip(self):
        settings = AuthSettings('https://team.example.com', 'team.example.com', True, True, b'x' * 32)
        self.assertEqual(settings.client_ip('127.0.0.1', '203.0.113.7'), '203.0.113.7')
        self.assertEqual(settings.client_ip('192.0.2.2', '203.0.113.7'), '192.0.2.2')
        self.assertEqual(settings.client_ip('127.0.0.1', 'bad, 203.0.113.7'), '127.0.0.1')

    def test_ngrok_uses_only_the_last_forwarded_ip_from_loopback(self):
        settings = AuthSettings('https://team.example.com', 'team.example.com', True, False, b'x' * 32,
                                trust_ngrok=True)
        header = 'untrusted, 198.51.100.1, \t203.0.113.7 '
        self.assertEqual(settings.client_ip('127.0.0.1', '192.0.2.3', header), '203.0.113.7')
        self.assertEqual(settings.client_ip('192.0.2.2', None, header), '192.0.2.2')
        self.assertEqual(replace(settings, trust_ngrok=False).client_ip('127.0.0.1', None, header), '127.0.0.1')
        self.assertEqual(settings.client_ip('::1', None, '198.51.100.1, 2001:0db8::7'), '2001:db8::7')
        self.assertEqual(settings.client_ip('::1', None, '::ffff:203.0.113.7'), '203.0.113.7')
        for malformed in (None, '203.0.113.7,', '203.0.113.7, bad', '203.0.113.7:80',
                          'fe80::1%eth0', '[2001:db8::7]:443'):
            with self.subTest(header=malformed):
                self.assertEqual(settings.client_ip('127.0.0.1', '192.0.2.3', malformed), '127.0.0.1')

    def test_proxy_trust_configuration_requires_https_and_one_provider(self):
        with patch.dict(os.environ, {'TPH_AUTH_SECRET': 'ab' * 32}, clear=True):
            self.assertFalse(AuthSettings.from_env(8000).trust_ngrok)
            os.environ['TPH_TRUST_NGROK'] = '1'
            with self.assertRaisesRegex(ValueError, 'TPH_TRUST_NGROK requires an HTTPS'):
                AuthSettings.from_env(8000)
            os.environ['TPH_PUBLIC_ORIGIN'] = 'https://team.example.com'
            self.assertTrue(AuthSettings.from_env(8000).trust_ngrok)
            os.environ['TPH_TRUST_CLOUDFLARE'] = '1'
            with self.assertRaisesRegex(ValueError, 'Enable only one'):
                AuthSettings.from_env(8000)
            os.environ['TPH_TRUST_NGROK'] = '0'
            self.assertTrue(AuthSettings.from_env(8000).trust_cloudflare)
