"""Check the Gmail adapter without contacting an SMTP server."""

import unittest
from unittest.mock import patch

from backend.mailer import Mailer


class MailerTest(unittest.TestCase):
    def test_tls_and_environment_credentials(self):
        env = {'TPH_SMTP_USER': 'sender@gmail.com', 'TPH_SMTP_APP_PASSWORD': 'abcd efgh ijkl mnop'}
        with patch.dict('os.environ', env, clear=True), patch('backend.mailer.smtplib.SMTP_SSL') as ssl:
            mailer = Mailer.from_env()
            mailer.login_code('guest@example.com', '001234')
            self.assertEqual(ssl.call_args.args, ('smtp.gmail.com', 465))
            self.assertIsNotNone(ssl.call_args.kwargs['context'])
            smtp = ssl.return_value.__enter__.return_value
            smtp.login.assert_called_once_with('sender@gmail.com', 'abcdefghijklmnop')
            message = smtp.send_message.call_args.args[0]
            self.assertEqual(message['To'], 'guest@example.com')
            self.assertIn('001234', message.get_content())
            self.assertNotIn('abcdefghijklmnop', message.as_string())
