"""Expiry, OTP attempt limits, and trusted proxy configuration."""

import tempfile
import unittest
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
