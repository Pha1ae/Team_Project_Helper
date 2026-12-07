Team Project Helper — 이메일 인증 / 邮箱验证码登录

- Python 3.10 이상 / Python 3.10 或更新版本，无需 pip 或 npm。
- 비밀번호 대신 이메일 인증 코드를 사용합니다. 처음 코드를 확인하면 계정이 만들어집니다.
  使用邮箱验证码登录，首次验证后自动创建账号。仅可访问自己创建或受邀加入的项目。
- Gmail SMTP, .env, Cloudflare Tunnel, 기존 프로젝트 연결: README.md 참고.
  Gmail SMTP 的 .env 配置、Cloudflare Tunnel 和已有成员绑定的操作步骤见 README.md。
- Python 서버는 127.0.0.1에만 바인딩합니다. 공개 HTTPS 접속은 로컬 Cloudflare Tunnel을 사용하세요.
  Python 源站只监听本机，通过 Cloudflare Tunnel 提供公网 HTTPS，不要开放 8000 端口。
- 백업은 서버를 멈춘 뒤 data 폴더 전체를 복사하세요. 계정 DB와 개인 일정도 이 안에 있습니다.
  停止服务后备份整个 data 目录（含账号 SQLite、课表、项目和附件）。

- 새 계정에 개인 HISNet 예시 프로젝트가 만들어집니다. 삭제 후 목록에서 다시 만들 수 있습니다.
  新账号自动获得独立的 HISNet 示例项目；删除后可从列表重新创建。
