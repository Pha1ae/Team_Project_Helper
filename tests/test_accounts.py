"""Expiry, OTP attempt limits, and trusted proxy configuration."""

import os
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
