"""Start Team Project Helper behind a local HTTPS tunnel, or on loopback."""

import os
import threading
from http.server import ThreadingHTTPServer

from backend import config
from backend.accounts import Accounts, AuthSettings
from backend.http import Handler
from backend.mailer import Mailer


class Server(ThreadingHTTPServer):
    request_queue_size = 64

    def __init__(self, address, settings, accounts, mailer):
        self.settings = settings
        self.accounts = accounts
        self.mailer = mailer
        self.workers = threading.BoundedSemaphore(64)
        super().__init__(address, Handler)

    def process_request(self, request, address):
        if not self.workers.acquire(blocking=False):
            self.shutdown_request(request)
            return
        try:
            super().process_request(request, address)
        except BaseException:
            self.workers.release()
            raise

    def process_request_thread(self, request, address):
        try:
            super().process_request_thread(request, address)
        finally:
            self.workers.release()


def main():
    host = os.environ.get('TPH_HOST', '127.0.0.1')
    if host not in ('127.0.0.1', 'localhost'):
        raise SystemExit('The origin must bind to loopback. Publish it via Cloudflare Tunnel, not TPH_HOST=0.0.0.0.')
    try:
        port = int(os.environ.get('TPH_PORT', '8000'))
        settings = AuthSettings.from_env(port)
        mailer = Mailer.from_env()
    except ValueError as error:
        raise SystemExit(f'Configuration error: {error}') from None

    accounts = Accounts(config.DATA / 'accounts.sqlite3', settings.secret)
    with Server((host, port), settings, accounts, mailer) as server:
        print(f'Listening on {host}:{port} | Browser URL: {settings.origin} | '
              f'Gemini: {bool(config.KEY) or config.MOCK} | mock: {config.MOCK}', flush=True)
        server.serve_forever()


if __name__ == '__main__':
    main()
