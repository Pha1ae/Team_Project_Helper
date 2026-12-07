# Team Project Helper

团队项目工作区：任务、会议记录、资料、共同空闲时间和可选的 Gemini 助手。前端是原生 JavaScript，后端只用 Python 3.10+ 标准库，不需要 npm、pip 或构建步骤。

## 1. 在 `.env` 配置 Gmail 验证码

服务器和 `manage.py` 会自动读取**项目根目录**的 `.env`；已设置的系统环境变量（包括当前 PowerShell 的 `$env:`）优先。配置好后，新开窗口不必重新输入。

如果没有 `.env`，在项目目录用 `Copy-Item .env.example .env` 创建。用文本编辑器打开 `.env`，替换示例值：

```dotenv
TPH_SMTP_USER=your-sender@gmail.com
TPH_SMTP_APP_PASSWORD=your-gmail-app-password
TPH_AUTH_SECRET=用你原来的64位十六进制密钥
GEMINI_API_KEY=
```

- 已有 `TPH_AUTH_SECRET` 就填回原值；全新安装且该项留空时，用 `python -c "import secrets; print(secrets.token_hex(32))"` 生成一次并保存。不要每次启动重新生成。`TPH_SMTP_APP_PASSWORD` 是 Gmail 应用专用密码，不是 Google 账号登录密码。
- 默认 SMTP 是 `smtp.gmail.com:465`（隐式 SSL/TLS）。可用 `TPH_SMTP_HOST` 和 `TPH_SMTP_PORT` 覆盖；不要把 Gmail 的 STARTTLS 端口 `587` 用在这里。
- `.env` 使用 UTF-8，支持 `KEY=value`、单引号或双引号和 `#` 注释。有空格的路径可加引号；路径中的反斜杠按原样读取。不执行命令，也不展开变量。
- `.env` 是本机明文配置，已被 Git 忽略。不要上传，也不要放进分享的 ZIP；用不含凭据的 [`.env.example`](.env.example) 作模板。
- 不使用 AI 就留空 `GEMINI_API_KEY`，启动时不再询问。`TPH_MOCK_AI=1` 只模拟 Gemini，不模拟邮件或绕过登录。

保存后在项目目录运行 `python server.py`。未配置 Tunnel 时，从 `http://127.0.0.1:8000` 访问；本地测试仍会真实发邮件。修改 `.env` 后需要重启服务器。

## 2. 通过本机 Tunnel 提供 HTTPS 访问

### ngrok

运行 `ngrok http http://127.0.0.1:8000`，把 ngrok 显示的 HTTPS 地址填入项目根目录的 `.env`，再重启 `python server.py`：

```dotenv
TPH_PUBLIC_ORIGIN=https://你的实际-ngrok-域名
TPH_TRUST_NGROK=1
TPH_TRUST_CLOUDFLARE=0
```

- 保留公开域名作为 `Host`，不要使用 `--host-header=rewrite`。用同一个 HTTPS 地址访问，地址变更时需更新 `.env` 并重启服务。
- 只在本机 ngrok agent 直接转发到回环源站、并由 ngrok 在 `X-Forwarded-For` 末尾追加真实客户端地址时启用信任。源站仅在连接来自回环地址时使用最后一个合法地址；最后一项缺失或非法时按连接地址限流，不会回退到前面可能由客户端提供的值。不要开放公网 `8000` 端口，也不要让其他本机代理或不受信任的本机应用直接转发到可信源站。
- `TPH_TRUST_NGROK` 和 `TPH_TRUST_CLOUDFLARE` 不能同时开启，不用 Tunnel 时两项都关闭。若系统环境变量中已设置旧值，需一起修改；系统变量优先于 `.env`。

### Cloudflare Tunnel

在同一个 `.env` 设置以下配置，并换成你的公开主机名，然后运行 `python server.py`：

```dotenv
TPH_PUBLIC_ORIGIN=https://projects.example.com
TPH_TRUST_CLOUDFLARE=1
TPH_TRUST_NGROK=0
```

在 Cloudflare Tunnel 的公开主机名设置中，将服务指向 **`http://127.0.0.1:8000`**。源站收到的 `Host` 必须与公开地址一致；如果做过请求头覆盖，把 **HTTP Host Header** 设为 `projects.example.com`。如果你通过本地配置文件管理命名 Tunnel，可按下面合并对应 `ingress` 条目（保留原有的 tunnel ID 和凭据配置）：

```yaml
ingress:
  - hostname: projects.example.com
    service: http://127.0.0.1:8000
    originRequest:
      httpHostHeader: projects.example.com
  - service: http_status:404
```

- 浏览器使用 `https://projects.example.com`，不要混用 localhost、备用域名或 HTTP。应用会校验 `Host` 和写请求的 `Origin`。
- 在 Cloudflare 开启 HTTPS 跳转；不要为此主机启用覆盖源站的页面/API 缓存规则。建议另外在 Cloudflare 对 `/api/auth/code` 和 `/api/auth/verify` 设置边缘限流或防滥用规则。
- 只让本机的 `cloudflared` 连接源站，不要把 Python 的 `8000` 端口转发到公网或设成 `0.0.0.0`。开启 `TPH_TRUST_CLOUDFLARE` 后，仅对来自回环地址的连接使用有效的 `CF-Connecting-IP` 做限流；不会信任通用的 `X-Forwarded-For`。没有本机 Tunnel 时不要开启这项。
- 上线前用两个独立浏览器会话验证真实 Gmail 收信和邀请流程，并确认未登录或未加入的邮箱打不开项目与附件。自动测试不会连接真实 Gmail 或 Tunnel。

## 3. 登录、邀请与绑定旧项目

- 输入邮箱后，未记住的浏览器需要收取 6 位验证码；首次验证成功才创建账号。用户可创建自己的项目，创建者在项目内用「팀원 초대 / Invite member」输入对方邮箱。已验证的受邀用户立即能看到项目；未注册的受邀者用同一邮箱首次验证后自动加入。
- 验证码页面可勾选「记住此浏览器 30 天」。之后在同一浏览器输入同一邮箱即可登录，不再发码。新设备、清除 Cookie 或满 30 天后仍需验证；旧账号也需要至少在此浏览器重新验证一次才能记住。项目列表的普通退出保留记住状态，「退出并忘记此浏览器」会撤销它。共享设备请勿勾选。
- 用户创建的普通项目由所有者从项目卡片菜单编辑或删除。删除后立即从所有成员列表移除，服务器保留项目数据与附件供管理员离线恢复；内置历史项目不通过此菜单删除。
- 邀请邮件里的地址只是普通项目链接，**不是**访问令牌。用其他邮箱登录或转发链接都不会获得访问权限。项目页面、元数据、工作区状态、写操作、附件、AI 接口和旧版默认项目路由都检查成员权限。
- 旧版示例和项目文件不变，但不会自动对任何新邮箱开放。**先停止 Python 服务器并备份整个 `data/`**，确认项目的 `.env` 已配置 `TPH_AUTH_SECRET`，然后执行：

```powershell
python manage.py projects
python manage.py members default
python manage.py bind default 'owner@example.com' --member '팀원 A' --owner
python manage.py bind default 'teammate@example.com' --member '팀원 B'
```

`--member` 用 `members` 输出里的原名。每个旧项目最多为一名现有成员加 `--owner`，只有所有者能发邀请。HISNet 项目 ID 是 `08b0b3da2cfa49babe5f934b25196666`；同样可先列出成员再绑定。`bind` 只在本地登记，不会发送邀请邮件，也不会代替邮箱验证。先绑定已有身份，再使用网页邀请新成员。未绑定的历史成员仍保留在团队和任务记录中，不会获得登录权限。

**课表共享：** 周模板和每周例外绑定到已经验证的账号，跨成员项目生效；会议和预约仍各项目独立。首次绑定一个带旧课表的身份时，旧课表会导入共享课表；如果账号已有共享课表，以共享课表为准，不用后续绑定覆盖它。其他旧课表原样留在项目 JSON 中。

## Sample Project / 예시 프로젝트

- 新账号首次验证邮箱成功时，项目列表会自动出现一份私人 HISNet 副本，标有 **Sample Project / 예시 프로젝트**。旧账号可在列表点击「예시 프로젝트 만들기 / Create Sample Project」。
- 副本保留示例任务、会议、会议记录、资料链接和报告 PDF，并提供两名虚拟成员的示例课表。可在列表修改副本名称与说明，进入后可修改内容。虚拟成员没有真实账号，示例项目不能发送邀请；更改示例课表和每周例外不会同步到个人或真实项目。
- 删除会移除该账号的副本和在其中新增的附件。删除后列表会再次出现创建入口；点它会创建一个全新的副本，不会恢复之前的编辑。再次登录不会自动补回已删除的副本。
- 模板来自程序内置的 HISNet 数据，而不是目前可通过邮箱绑定的旧 HISNet 项目。现有项目和权限不变。示例中的打包 PDF 和 Figma 链接会随副本提供给每个已验证账号；若要对外开放注册，请确认这些资料适合分发。

## 4. 会话和限流

- 验证码 10 分钟有效、最多输错 5 次、用过即失效。重发间隔 60 秒；同邮箱最多 5 封验证码/小时，同 IP 最多 15 封/小时；校验按邮箱和 IP 另行限流。数据库持久化保存限流事件和验证码的带密钥摘要，不保存明文验证码。
- 会话 24 小时到期，登出会在服务端撤销当前会话。公网使用 `__Host-` Cookie（`Secure`、`HttpOnly`、`SameSite=Lax`）；数据库只保存会话令牌摘要。记住浏览器同样使用 HttpOnly Cookie，令牌每次使用后轮换，且不续期。
- 邀请、邮件总量、项目创建、工作区修改/上传和 AI 调用都有请求频率限制。达到限制时 API 返回 `429` 和 `Retry-After`。受信任成员可共同编辑项目内容，其中只有所有者能邀请。
- 新账号、会话、邀请、共享课表和私人示例副本保存在 `data/accounts.sqlite3`；真实项目仍在 `data/project.json`、`data/projects/` 和相应的 `uploads/` 目录。示例中新增的附件位于 `data/samples/`。迁移或备份时先停服务，复制整个 `data/`。若指定 `TPH_DATA_DIR`，管理命令和服务器须使用同一路径。**备份包含邮箱与项目资料，不要公开。**

## 功能与代码入口

| 功能 | 路径 |
| --- | --- |
| 启动、公网配置与请求路由 | `server.py`、`backend/http.py` |
| 邮箱、账号、验证码、会话、邀请 | `backend/accounts.py`、`backend/mailer.py`、`web/js/login.js` |
| HISNet 示例模板和私人副本 | `backend/sample_projects.py`、`backend/demo_data.py` |
| 项目、共享课表、旧成员绑定 | `backend/projects.py`、`backend/workspace.py`、`manage.py` |
| 项目列表与项目界面 | `web/js/project-picker.js`、`web/js/main.js`、`web/js/features/` |
| AI 草稿与图片识别 | `backend/ai.py`、`backend/assistant_plan.py` |
| 样式与韩英界面 | `web/style.css`、`web/styles/`、`web/js/en.js` |

仍可导入 UTF-8 `.txt` 会议记录、预览并确认 AI 建议、用课表截图生成 30 分钟空闲格，以及按版本管理文件和链接。在日程页通过「시간표 등록 / Set timetable」上传图片可更新默认周课表；直接点击日历格只修改所选周。只有全员空闲且不重叠的时间可预订。使用 Gemini 时，请求中必要的项目数据或所选课表图片会发送给 Google；不要提交敏感内容。

## 当前样式：Material 3 Expressive

登录、项目列表和工作区都只从 `web/style.css` 加载样式。该入口依次导入 `web/styles/layout.css`（页面布局、尺寸、断点和滚动规则）、`web/styles/action-popover.css`（菜单定位和行布局）以及 `web/styles/material-expressive.css`（主题色、圆角、阴影与交互状态）。旧版和临时诊断样式已移除，避免出现第二套布局规则。

工作区固定在视口内，右侧面板分配标题栏以下的空间。日程的行高随面板变化，桌面和较宽的屏幕优先完整显示时间表；触屏小窗口保留可点击尺寸，必要时仅在日历或对应面板内滚动。

## 测试

```powershell
python -B -m unittest discover -s tests -v
node --test tests/resources.test.mjs
```

Node.js 22.7+ 只用于运行前端测试。后端测试使用临时项目数据、模拟邮件和模拟 AI，不改现有数据、不发真实邮件。覆盖 OTP 过期、尝试与重发限制、会话和登出、权限隔离、共享课表、示例创建与删除、示例课表隔离、旧数据、会议冲突与资料回滚。
