"""Cover private .env parsing and precedence without loading actual credentials."""

import tempfile
import unittest
from pathlib import Path

from backend.env import load_env


class EnvTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.path = Path(tmp.name) / '.env'

    def test_bom_comments_literals_and_precedence(self):
        self.path.write_text('''# fixture
TPH_SMTP_APP_PASSWORD="sample value # here" # this is a comment
export TPH_HOST=127.0.0.1  # local
TPH_DATA_DIR='C:\\Data folder\\team'
TPH_PORT=9000
GEMINI_API_KEY=
UNQUOTED=value#kept
LITERAL=$(not-run)
''', encoding='utf-8-sig')
        environ = {'TPH_PORT': '8000'}
        load_env(self.path, environ)
        self.assertEqual(environ, {
            'TPH_SMTP_APP_PASSWORD': 'sample value # here', 'TPH_HOST': '127.0.0.1',
            'TPH_DATA_DIR': r'C:\Data folder\team', 'TPH_PORT': '8000', 'GEMINI_API_KEY': '',
            'UNQUOTED': 'value#kept', 'LITERAL': '$(not-run)',
        })

    def test_missing_file_is_optional_and_external_empty_value_wins(self):
        environ = {'GEMINI_API_KEY': ''}
        load_env(self.path, environ)
        self.path.write_text('GEMINI_API_KEY=fixture\n', encoding='utf-8')
        load_env(self.path, environ)
        self.assertEqual(environ, {'GEMINI_API_KEY': ''})

    def test_invalid_file_does_not_leak_values_or_load_partial_results(self):
        self.path.write_text('ABC=fixture\nSECRET="sensitive fixture\n', encoding='utf-8')
        environ = {}
        with self.assertRaisesRegex(ValueError, r':2: invalid quoted value\.') as error:
            load_env(self.path, environ)
        self.assertNotIn('sensitive fixture', str(error.exception))
        self.assertEqual(environ, {})
