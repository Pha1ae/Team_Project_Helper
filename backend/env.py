"""Read a local .env file without dependencies or shell execution."""

import os
import re

ASSIGNMENT = re.compile(r'(?:export\s+)?([A-Za-z_][A-Za-z_0-9]*)\s*=\s*(.*)')
QUOTED = re.compile(r"(?:'([^']*)'|\"([^\"]*)\")[ \t]*(?:#.*)?")


def load_env(path, environ=None):
    """Load .env defaults; values already in the process environment take precedence."""
    if environ is None:
        environ = os.environ
    try:
        source = path.read_text(encoding='utf-8-sig')
    except FileNotFoundError:
        return
    except UnicodeError:
        raise ValueError(f'{path}: save this file as UTF-8.') from None
    except OSError:
        raise ValueError(f'{path}: could not read configuration.') from None

    values = {}
    for number, line in enumerate(source.splitlines(), 1):
        line = line.strip()
        if not line or line.startswith('#'):
            continue
        match = ASSIGNMENT.fullmatch(line)
        if not match or '\x00' in line:
            raise ValueError(f'{path}:{number}: expected KEY=value.')
        key, value = match.groups()
        if value.startswith(('"', "'")):
            quoted = QUOTED.fullmatch(value)
            if not quoted:
                raise ValueError(f'{path}:{number}: invalid quoted value.')
            value = quoted[1] if quoted[1] is not None else quoted[2]
        else:
            value = '' if value.startswith('#') else re.split(r'\s+#', value, maxsplit=1)[0].rstrip()
        values[key] = value

    for key, value in values.items():
        environ.setdefault(key, value)
