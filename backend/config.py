"""Runtime configuration shared by the server and services."""

import datetime as dt
import os
from pathlib import Path

from .env import load_env

ROOT = Path(__file__).resolve().parent.parent
try:
    load_env(ROOT / ".env")
except ValueError as error:
    raise SystemExit(f"Configuration error: {error}") from None

DATA = Path(os.environ.get("TPH_DATA_DIR", str(ROOT / "data")))

WEB_ROOT = ROOT / "web"
KEY = os.environ.get("GEMINI_API_KEY", "")
MODEL = os.environ.get("GEMINI_MODEL", "gemini-3.8-flash")
MOCK = os.environ.get("TPH_MOCK_AI") == "1"
START = dt.date(2026, 8, 31)
END = dt.date(2026, 12, 18)
MEMBERS = ["팀원 A", "팀원 B", "팀원 C", "팀원 D"]
