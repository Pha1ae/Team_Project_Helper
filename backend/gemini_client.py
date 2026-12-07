"""Bounded, shared transport for Gemini's non-streaming generation API."""

import datetime as dt
import http.client
import json
import logging
import math
import re
import time
from email.utils import parsedate_to_datetime
from urllib.error import HTTPError, URLError
from urllib.request import urlopen

LOG = logging.getLogger(__name__)
ATTEMPT_TIMEOUT = 20
TOTAL_TIMEOUT = 50
BACKOFF = (1, 2, 4)
MAX_AUTO_DELAY = 8
MAX_RESPONSE = 2 * 1024 * 1024
TRANSIENT = {502, 503, 504}

ERRORS = {
    'AI_BUSY': (503, 'AI 서비스가 일시적으로 혼잡합니다. 잠시 후 다시 시도하세요.'),
    'AI_LIMIT': (429, 'AI 요청 사용 한도에 도달했습니다. 잠시 후 다시 시도하세요.'),
    'AI_NETWORK': (502, 'AI 서비스에 연결할 수 없습니다. 네트워크 연결을 확인하세요.'),
    'AI_TIMEOUT': (504, 'AI 응답 시간이 초과되었습니다. 다시 시도하세요.'),
    'AI_CONFIG': (503, 'AI 서비스 설정에 문제가 있습니다. 관리자에게 문의하세요.'),
    'AI_FAILED': (502, 'AI 요청에 실패했습니다. 잠시 후 다시 시도하세요.'),
}


class GeminiError(Exception):
    def __init__(self, code, *, status=None, retry_after=None):
        default_status, message = ERRORS[code]
        super().__init__(message)
        self.code = code
        self.status = default_status if status is None else status
        self.retry_after = retry_after

    def body(self):
        return {'code': self.code, 'error': str(self)}


def retry_after_seconds(value):
    if not value:
        return None
    value = value.strip()
    if re.fullmatch(r'[0-9]{1,10}', value):
        return int(value)
    try:
        date = parsedate_to_datetime(value)
        if date.tzinfo is None:
            date = date.replace(tzinfo=dt.timezone.utc)
        return max(0, math.ceil((date - dt.datetime.now(dt.timezone.utc)).total_seconds()))
    except (TypeError, ValueError, OverflowError):
        return None


def _error_detail(response):
    # Inspect only bounded error bodies; never log or return their text verbatim.
    try:
        body = json.loads(response.read(32 * 1024))
        error = body.get('error') if isinstance(body, dict) else None
        return error if isinstance(error, dict) else {}
    except (ValueError, OSError, http.client.HTTPException):
        return {}


def _http_failure(response):
    status = response.code
    after = retry_after_seconds(response.headers.get('Retry-After')) if response.headers else None
    if status in TRANSIENT:
        return GeminiError('AI_BUSY', retry_after=after), True, 'temporary'
    if status in (401, 403, 404):
        return GeminiError('AI_CONFIG'), False, 'credentials-or-model'
    if status not in (400, 429):
        return GeminiError('AI_FAILED'), False, 'upstream-error'

    detail = _error_detail(response)
    metadata = json.dumps(detail, ensure_ascii=False).lower()
    if status == 400:
        invalid_key = any(mark in metadata for mark in ('api_key_', 'api key', 'apikey'))
        return GeminiError('AI_CONFIG' if invalid_key else 'AI_FAILED',
                           status=None if invalid_key else 400), False, 'key' if invalid_key else 'request'

    hard_limit = re.search(
        r'per.?day|per.?month|daily|monthly|billing|hard.?limit|limit["\s:]+0\b|quotaValue["\s:]+0\b',
        metadata, re.I,
    )
    if hard_limit:
        return GeminiError('AI_LIMIT', retry_after=after), False, 'quota'
    brief_limit = re.search(r'per.?minute|per.?second|rate_limit_exceeded', metadata)
    if after is None:
        details = detail.get('details', [])
        if isinstance(details, list):
            for item in details:
                if isinstance(item, dict) and item.get('@type') == 'type.googleapis.com/google.rpc.RetryInfo':
                    delay = re.fullmatch(r'([0-9]{1,9}(?:\.[0-9]{1,9})?)s', str(item.get('retryDelay', '')))
                    if delay:
                        after = math.ceil(float(delay[1]))
                        break
    return GeminiError('AI_LIMIT', retry_after=after), after is not None or bool(brief_limit), 'rate-limit'


def _read_generation(response, deadline):
    data = bytearray()
    read = getattr(response, 'read1', response.read)
    # read1 allows budget checks between chunks even if the peer sends slowly.
    while True:
        if time.monotonic() >= deadline:
            raise TimeoutError
        chunk = read(min(65536, MAX_RESPONSE + 1 - len(data)))
        if not chunk:
            return data
        data.extend(chunk)
        if len(data) > MAX_RESPONSE:
            raise ValueError('Response too large')


def generate(request, *, kind, on_retry=None):
    deadline = time.monotonic() + TOTAL_TIMEOUT
    for attempt in range(len(BACKOFF) + 1):
        now = time.monotonic()
        remaining = deadline - now
        if remaining <= 0:
            LOG.warning('Gemini kind=%s budget exhausted before attempt=%d', kind, attempt + 1)
            raise GeminiError('AI_TIMEOUT')
        try:
            timeout = min(ATTEMPT_TIMEOUT, remaining)
            attempt_deadline = now + timeout
            with urlopen(request, timeout=timeout) as response:
                raw = _read_generation(response, attempt_deadline)
            if time.monotonic() >= attempt_deadline:
                raise TimeoutError
            return json.loads(raw)
        except HTTPError as response:
            with response:
                failure, can_retry, reason = _http_failure(response)
            delay = max(BACKOFF[attempt], failure.retry_after or 0) if attempt < len(BACKOFF) else None
            retry = can_retry and delay is not None and delay <= MAX_AUTO_DELAY and time.monotonic() + delay < deadline
            LOG.warning('Gemini kind=%s HTTP=%d reason=%s attempt=%d retry_in=%s',
                        kind, response.code, reason, attempt + 1, delay if retry else None)
            if not retry:
                raise failure from None
        except (OSError, http.client.HTTPException) as error:
            cause = error.reason if isinstance(error, URLError) else error
            code = 'AI_TIMEOUT' if isinstance(cause, TimeoutError) else 'AI_NETWORK'
            LOG.warning('Gemini kind=%s transport=%s attempt=%d code=%s',
                        kind, type(cause).__name__, attempt + 1, code)
            raise GeminiError(code) from None
        except ValueError as error:
            LOG.warning('Gemini kind=%s invalid response (%s)', kind, type(error).__name__)
            raise GeminiError('AI_FAILED') from None
        if on_retry:
            on_retry(attempt + 1)
        time.sleep(delay)
