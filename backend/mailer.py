"""Gmail SMTP transport (implicit TLS, no credentials in logs or responses)."""

import os
import smtplib
import ssl
import threading
from dataclasses import dataclass, field
from email.message import EmailMessage

from .accounts import OTP_SECONDS, normalize_email


class MailUnavailable(Exception):
    pass


MAIL_SLOTS = threading.BoundedSemaphore(4)


@dataclass(frozen=True)
class Mailer:
    user: str
    password: str = field(repr=False)
    host: str = 'smtp.gmail.com'
    port: int = 465

    @classmethod
    def from_env(cls):
        try:
            user = normalize_email(os.environ.get('TPH_SMTP_USER', ''))
        except ValueError:
            raise ValueError('Set TPH_SMTP_USER to your Gmail address in .env.') from None
        password = ''.join(os.environ.get('TPH_SMTP_APP_PASSWORD', '').split())
        if not password:
            raise ValueError('Set TPH_SMTP_APP_PASSWORD to your Gmail app password.')
        return cls(user, password, os.environ.get('TPH_SMTP_HOST', 'smtp.gmail.com'),
                   int(os.environ.get('TPH_SMTP_PORT', '465')))

    def send(self, recipient, subject, body):
        message = EmailMessage()
        message['From'] = self.user
        message['To'] = recipient
        message['Subject'] = subject
        message.set_content(body)
        if not MAIL_SLOTS.acquire(blocking=False):
            raise MailUnavailable
        try:
            with smtplib.SMTP_SSL(self.host, self.port, timeout=10, context=ssl.create_default_context()) as smtp:
                smtp.login(self.user, self.password)
                smtp.send_message(message)
        except (OSError, smtplib.SMTPException, ValueError) as error:
            # Exception text from remote SMTP servers can contain email addresses.
            print(f'SMTP delivery failed ({type(error).__name__}).', flush=True)
            raise MailUnavailable from None
        finally:
            MAIL_SLOTS.release()

    def login_code(self, recipient, code):
        self.send(recipient, 'Team Project Helper 로그인 코드 / Sign-in code',
                  f'로그인 코드 / Sign-in code: {code}\n\n'
                  f'{OTP_SECONDS // 60}분 동안 유효합니다. / Valid for {OTP_SECONDS // 60} minutes.\n'
                  '요청하지 않았다면 무시하세요. / If you did not request this, ignore this message.')

    def invite(self, recipient, name, url):
        self.send(recipient, 'Team Project Helper 프로젝트 초대 / Project invitation',
                  f'{name}\n\n초대받은 이메일로 로그인하세요. / Sign in with the invited email address.\n{url}')
