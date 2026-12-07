# Team Project Helper

团队项目工作区：任务、会议记录、资料、共同空闲时间和可选的 Gemini 助手。前端是原生 JavaScript，后端只用 Python 3.10+ 标准库，不需要 npm、pip 或构建步骤。

> **한국어 안내:** Python 3.10 이상이 필요하며 pip·npm 설치는 필요 없습니다. 이메일 인증 코드로 로그인하고, 처음 인증하면 계정과 개인 HISNet 예시 프로젝트가 만들어집니다. 외부 HTTPS 접속은 로컬 터널을 사용하며, 백업할 때는 서버를 멈추고 `data/` 전체를 복사하세요.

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

### Sample Project / 예시 프로젝트

- 新账号首次验证邮箱成功时，项目列表会自动出现一份私人 HISNet 副本，标有 **Sample Project / 예시 프로젝트**。旧账号可在列表点击「예시 프로젝트 만들기 / Create Sample Project」。
- 副本保留示例任务、会议、会议记录、资料链接和报告 PDF，并提供两名虚拟成员的示例课表。可在列表修改副本名称与说明，进入后可修改内容。虚拟成员没有真实账号，示例项目不能发送邀请；更改示例课表和每周例外不会同步到个人或真实项目。
- 删除会移除该账号的副本和在其中新增的附件。删除后列表会再次出现创建入口；点它会创建一个全新的副本，不会恢复之前的编辑。再次登录不会自动补回已删除的副本。
- 模板来自程序内置的 HISNet 数据，而不是目前可通过邮箱绑定的旧 HISNet 项目。现有项目和权限不变。示例中的打包 PDF 和 Figma 链接会随副本提供给每个已验证账号；若要对外开放注册，请确认这些资料适合分发。

## 4. 会话和限流

- 验证码 10 分钟有效、最多输错 5 次、用过即失效。重发间隔 60 秒；同邮箱最多 5 封验证码/小时，同 IP 最多 15 封/小时；校验按邮箱和 IP 另行限流。数据库持久化保存限流事件和验证码的带密钥摘要，不保存明文验证码。
- 会话 24 小时到期，登出会在服务端撤销当前会话。公网使用 `__Host-` Cookie（`Secure`、`HttpOnly`、`SameSite=Lax`）；数据库只保存会话令牌摘要。记住浏览器同样使用 HttpOnly Cookie，令牌每次使用后轮换，且不续期。
- 邀请、邮件总量、项目创建、工作区修改/上传和 AI 调用都有请求频率限制。达到限制时 API 返回 `429` 和 `Retry-After`。受信任成员可共同编辑项目内容，其中只有所有者能邀请。
- 新账号、会话、邀请、共享课表和私人示例副本保存在 `data/accounts.sqlite3`；真实项目仍在 `data/project.json`、`data/projects/` 和相应的 `uploads/` 目录。示例中新增的附件位于 `data/samples/`。迁移或备份时先停服务，复制整个 `data/`。若指定 `TPH_DATA_DIR`，管理命令和服务器须使用同一路径。**备份包含邮箱与项目资料，不要公开。**

## 项目结构与功能入口

```text
team-project-helper/
├── server.py          # HTTP 服务入口
├── manage.py          # 本地项目与成员管理
├── backend/           # 路由、业务逻辑、存储及内置示例资源
├── web/               # 登录、项目列表、工作区页面
│   ├── js/core/       # API、状态和共享交互
│   ├── js/features/   # 工作区各功能页面
│   ├── style.css      # 三个页面共用的样式入口
│   └── styles/        # 设计变量、布局、菜单和主题样式
├── tests/             # Python 与 Node.js 测试
├── .env.example       # 本地配置模板
└── data/              # 运行时数据（不纳入 Git）
```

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

## 视觉设计与样式维护

当前方案保留五张主页卡片、独立看板列、日历与预约面板、资料表格和会议记录双栏，同时采用紧凑侧栏、面包屑和低工具栏。冷中性背景区分导航、工作区和浮层；靛紫集中用于主操作、选中、进度与焦点。语义色和虚线仍用于区分状态、可用时间与当周例外。窄屏项目名溢出时以省略号显示，完整名称保留在文本与提示中。

工作区固定在视口内，右侧面板分配标题栏以下的空间，内容按需在各面板内滚动。日历在较宽的屏幕优先完整显示；触屏和小窗口优先保留可点击尺寸。资料搜索框宽屏最多 320 px，窄屏按可用空间收缩。悬停不改变尺寸，键盘焦点有明确轮廓，动画遵循系统的减少动态效果设置。

登录、项目列表和工作区统一从 `web/style.css` 加载样式，按以下顺序导入：

| 文件 | 职责 |
| --- | --- |
| [`tokens.css`](web/styles/tokens.css) | 全局颜色、文字、间距、圆角和动效变量 |
| [`layout.css`](web/styles/layout.css) | 控件尺寸、页面与组件布局、断点和滚动 |
| [`action-popover.css`](web/styles/action-popover.css) | 原生顶层菜单的定位、尺寸和行布局 |
| [`material-expressive.css`](web/styles/material-expressive.css) | 主题、视觉状态及动效，不负责页面尺寸 |

### 设计参考

| 参考 | 观察 | 在本项目中的取舍 |
| --- | --- | --- |
| [Linear 重设计](https://linear.app/now/how-we-redesigned-the-linear-ui)、[看板](https://linear.app/docs/board-layout)、[任务弹窗](https://linear.app/docs/creating-issues) | 浅色界面靠导航、工作区和浮层之间的微弱明度差建立层级；任务属性与正文分开，强调色集中在动作与状态 | 全局采用冷中性底色、小圆角和低对比分界。保留现有三列看板、属性区和提交操作，不借用品牌标识 |
| [Asana 项目管理](https://asana.com/uses/project-management) | 统计图示和数字是视觉焦点，详细记录保持较安静的背景 | 主页只在整体进度区增加淡靛紫底色和突出数字，其他四区保留中性 Surface |
| [Google Calendar](https://workspace.google.com/products/calendar/) | 网格作为背景，时间和地点易扫读，颜色主要落在事件或选中时段 | 保持时间格大小不变，用连续色阶区分团队可用度，保留当周例外的虚线 |
| [Calendly](https://calendly.com/features/scheduling)、[公开演示](https://calendly.com/) | 候选时段以简单、同级的选项呈现；选中和确认是两种不同的交互 | 保留先选时段再确认，未选为中性，已选为品牌色并保留单选标记 |
| [Google Drive](https://workspace.google.com/products/drive/) | 文件图标帮助定位标题，搜索与筛选是工具栏，文件不另套卡片 | 保留表格结构，增强搜索焦点、列标题和行悬停，低调区分文件与链接 |
| [Gmail](https://workspace.google.com/products/gmail/)、[阅读窗格帮助](https://support.google.com/mail/answer/9499937?hl=en) | 列表选中项清楚，阅读窗格保持白底和连续正文 | 将选中强调留在记录列表，正文区不加嵌套卡片 |
| [ChatGPT 官方输入框及会话截图](https://openai.com/index/introducing-chatgpt-search/) | 输入和发送同属一个容器，会话内容在白底展开，主操作集中在发送按钮 | 发送使用圆形图标按钮；只对用户消息做轻底色区分，保留自适应输入框和 Gemini 隐私页脚 |
| [Material 3 Motion](https://m3.material.io/styles/motion/overview) | 动效表达状态变化，不应打断内容操作 | 用短暂的颜色过渡和淡入表达反馈；尊重系统减少动态效果设置 |

### 视觉方案沿革

| Git 参考 | 内容 |
| --- | --- |
| `visual-baseline-round2`（`ae8e63f`） | 第一轮卡片式浅色基准，统一色彩、文字度量和交互状态 |
| `visual-experiment-round2`（`5350f7b`） | 第二轮连续工作区实验：倒 L 导航、平面分栏、全宽进度带、横排项目及左右分区的任务详情 |
| 当前整合版 | 恢复卡片、原任务详情和独立面板，保留紧凑导航及少量强调色 |

历史视觉验收使用测试数据，在 Chromium 中对照韩英界面及不同窗口宽度，覆盖登录、项目列表、五个工作区、任务操作、日历预约与出席、资料搜索与菜单、记录分栏、AI 输入与独立滚动。历史版本可通过以上 Git 引用查看，无需覆盖本地工作树。

## 测试

```powershell
python -B -m unittest discover -s tests -v
node --test tests/resources.test.mjs
```

Node.js 22.7+ 只用于运行前端测试。后端测试使用临时项目数据、模拟邮件和模拟 AI，不改现有数据、不发真实邮件。覆盖 OTP 过期、尝试与重发限制、会话和登出、权限隔离、共享课表、示例创建与删除、示例课表隔离、旧数据、会议冲突与资料回滚。
