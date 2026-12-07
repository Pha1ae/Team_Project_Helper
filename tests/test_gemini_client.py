"""Simulated provider responses: no external requests or real waits."""

import datetime as dt
import io
import json
import unittest
from email.utils import format_datetime
from urllib.error import HTTPError, URLError
from unittest.mock import Mock, call, patch

from backend import gemini_client as client


def upstream(status, message='', headers=None, details=None):
    body = {'error': {'message': message, 'details': details or []}}
    return HTTPError('https://example.invalid', status, message, headers or {},
                     io.BytesIO(json.dumps(body).encode()))


def success():
    return io.BytesIO(b'{"ok":true}')


class GeminiTransportTest(unittest.TestCase):
    def setUp(self):
        def start(obj, name):
            patcher = patch.object(obj, name)
            self.addCleanup(patcher.stop)
            return patcher.start()
        self.open = start(client, 'urlopen')
        self.sleep = start(client.time, 'sleep')
        self.logs = start(client, 'LOG')
        self.notify = Mock()

    def generate(self):
        return client.generate('fake-request', kind='assistant', on_retry=self.notify)

    def fail(self, code):
        with self.assertRaises(client.GeminiError) as result:
            self.generate()
        self.assertEqual(result.exception.code, code)
        return result.exception

    def test_temporary_errors_use_three_backoffs_then_succeed(self):
        self.open.side_effect = [upstream(503), upstream(502), upstream(504), success()]
        self.assertEqual(self.generate(), {'ok': True})
        self.assertEqual(self.sleep.call_args_list, [call(1), call(2), call(4)])
        self.assertEqual(self.notify.call_args_list, [call(1), call(2), call(3)])
        self.assertEqual(self.open.call_count, 4)

    def test_busy_exhaustion_never_sends_provider_detail(self):
        self.open.side_effect = [upstream(503, 'secret-key private-prompt') for _ in range(4)]
        error = self.fail('AI_BUSY')
        self.assertEqual(error.status, 503)
        self.assertEqual(self.open.call_count, 4)
        self.assertNotIn('secret-key', str(error) + str(self.logs.mock_calls))
        self.assertNotIn('private-prompt', str(error) + str(self.logs.mock_calls))

    def test_429_short_retry_after_is_honored(self):
        self.open.side_effect = [upstream(429, 'Try again', {'Retry-After': '5'}), success()]
        self.assertEqual(self.generate(), {'ok': True})
        self.sleep.assert_called_once_with(5)
        date = format_datetime(dt.datetime.now(dt.timezone.utc) + dt.timedelta(seconds=4), usegmt=True)
        self.assertIn(client.retry_after_seconds(date), (3, 4, 5))

    def test_429_long_delay_daily_quota_and_unknown_limit_do_not_retry(self):
        cases = [
            (upstream(429, 'Please wait', {'Retry-After': '60'}), 60),
            (upstream(429, 'GenerateRequestsPerDayPerProject', {'Retry-After': '2'}), 2),
            (upstream(429, 'Resource exhausted'), None),
            (upstream(429, 'quota exceeded, limit: 0, per minute', {'Retry-After': '2'}), 2),
        ]
        for response, after in cases:
            with self.subTest(after=after):
                self.open.reset_mock()
                self.open.side_effect = [response]
                self.assertEqual(self.fail('AI_LIMIT').retry_after, after)
                self.assertEqual(self.open.call_count, 1)
                self.sleep.assert_not_called()

    def test_429_retry_info_if_no_header(self):
        wait = {'@type': 'type.googleapis.com/google.rpc.RetryInfo', 'retryDelay': '2.8s'}
        self.open.side_effect = [upstream(429, details=[wait]), success()]
        self.assertEqual(self.generate(), {'ok': True})
        self.sleep.assert_called_once_with(3)

    def test_configuration_invalid_arguments_network_and_timeout(self):
        cases = [
            (upstream(400, 'API key invalid: secret-key'), 'AI_CONFIG'),
            (upstream(403), 'AI_CONFIG'),
            (upstream(404), 'AI_CONFIG'),
            (upstream(400, 'Invalid parameter private-prompt'), 'AI_FAILED'),
            (URLError('DNS failure secret-key'), 'AI_NETWORK'),
            (URLError(TimeoutError()), 'AI_TIMEOUT'),
            (TimeoutError(), 'AI_TIMEOUT'),
        ]
        for response, code in cases:
            with self.subTest(code=code):
                self.open.reset_mock()
                self.open.side_effect = [response]
                self.fail(code)
                self.assertEqual(self.open.call_count, 1)
                self.sleep.assert_not_called()
        self.assertNotIn('secret-key', str(self.logs.mock_calls))

    def test_budget_stops_another_attempt(self):
        self.open.side_effect = [upstream(503)]
        with patch.object(client.time, 'monotonic', side_effect=[0, 0, client.TOTAL_TIMEOUT - .1]):
            self.fail('AI_BUSY')
        self.sleep.assert_not_called()
        self.notify.assert_not_called()
