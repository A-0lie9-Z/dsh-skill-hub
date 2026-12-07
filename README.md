# Skill Hub

DeepSeek Harness 侧边栏插件：汇总本机所有 Agent Skill，区分安装来源，
标出每个 Skill 在当前 DSH 会话中的可调用性，并提供安装、共享与可恢复卸载。

## 功能

- 左侧边栏 `sidebar.panellist` 图标入口（层叠方块），主区 `main` 面板。
- 扫描目录：
  - 项目级：`<projectRoot>/.dsh/skills`、`<projectRoot>/.agents/skills`
  - 用户级：`~/.dsh/skills`、`~/.agents/skills`
  - 第三方：`~/.trae/skills`、`~/.workbuddy/skills`、`~/.openclaw/skills`、
    `~/.claude/skills`、`~/.codex/skills`、`~/.gemini/skills`、`~/.cursor/skills`
  - 自定义目录：面板“管理来源”中添加，持久化到 `~/.dsh/skill-hub.json`
- 解析 `SKILL.md` frontmatter（name/description/category/type/tags/`user-invocable`/
  `disable-model-invocation`），不引第三方依赖。
- 来源标签：DSH 原生、共享生态、Trae 安装、WorkBuddy 安装、OpenClaw、Claude Code、
  Codex、Gemini、Cursor、自定义目录、会话内置（由当前会话 preset 提供、没有本地目录的 Skill）。
- 面板结构：顶部工具栏 → 筛选大卡片（来源 tabs、类型 tabs、来源管理）→ 固定尺寸技能卡片网格。
  卡片上的“转为共享 / 转移 / 卸载”无需展开即可点击；点击卡片切换右侧完整路径、
  symlink 目标、调用权限与类型来源，再次点击同一卡片取消，悬停不触发。
- 类型分类：优先 frontmatter 的 `category`/`type`/`tags`，缺失时按名称与描述关键词
  回退到 11 个类别（编程开发、文档处理、表格数据、演示文稿、网络运维、浏览器自动化、
  测试质量、设计前端、记忆知识、办公协作、其他）。
- symlink / junction 安全处理：按 realpath 去重，详情中列出全部可见路径，循环链接跳过。
- 可调用性以**当前会话的 skill 目录**为准（与聊天输入框 `/` 菜单同源），
  但位于 DSH 原生扫描根目录（`<projectRoot>/.dsh/skills`、`<projectRoot>/.agents/skills`、
  `~/.dsh/skills`、`~/.agents/skills`、`customSkillDirs`）中的 Skill 即使会话目录未列出，
  也按 invocation 判为可调用；灰点只表示 invocation 关闭或完全不在 DSH 扫描范围内。
- 详情通过右侧常驻详情栏展示（单击卡片显示，再次单击同一卡片取消；悬停不触发），
  不再用浮动 tooltip 压住其他卡片；窄宽度下详情栏转为列表上方，仍然不重叠。
- 配色跟随主题且只做一处强调：来源 chip 与卡片左侧色条使用同一来源色，标题保持主题
  前景色，分类不再单独染色；可调用卡片带一层很浅的绿色底，不可调用卡片降低不透明度。
- “获取更多 Skill”打开 <https://www.skills.sh/>，“插件市场”打开 <https://www.dshplugin.store/>。
- 管理（全部经过确认对话框，宿主侧串行执行）：
  - **安装**：本地目录或 https Git 仓库（浅克隆深度 1，可指定子目录）；
  - **转移 / 共享**：把 Skill 复制或移动到另一个可写根目录，一键“转为共享”到
    `.agents/skills`，让其他 Agent 与 skills.sh 生态可以发现它；
  - **卸载**：移动到 `~/.dsh/skill-hub-trash` 回收站而不是删除，可恢复；
  - 写操作只允许落在已扫描的 Skill 根目录下，路径经 realpath 校验，拒绝遍历与
    根目录外目标；symlink 卸载只移除链接本身。
- 扫描与展示仍为只读，不编辑任何 SKILL.md；激活后扫描一次，之后只由“刷新”、
  来源或 Skill 变更触发，不在后台轮询。

## 目录结构

```
skill-hub/
  package.json          DSH bundle 声明（dsh.bundle.patch / dsh.client）
  cordis.patch.yml      插入 bundle 的 patch
  index.js              宿主侧：扫描、catalog、HTTP 路由、外部跳转
  lib/frontmatter.js    零依赖 YAML frontmatter 子集解析
  lib/scan.js           目录扫描、symlink 去重、来源/层级判定
  lib/catalog.js        DSH 活目录匹配与可调用性 verdict
  lib/classify.js       frontmatter/关键词 → 11 类技能分类（带配色 tone）
  lib/config.js         ~/.dsh/skill-hub.json 读写与来源去重
  lib/manage.js         安装/转移/回收站/恢复/清空，路径与 realpath 校验
  client.js             浏览器侧：侧边栏入口 + 筛选卡片/技能卡片/管理对话框
  SKILL.md              本插件自身的 Skill 描述
  test/scan.test.mjs    扫描/解析/判定单元测试
  test/host.test.mjs    宿主侧路由 smoke 测试（含生命周期）
  test/manage.test.mjs  安装/转移/卸载/回收站单元测试
  test/live-scan.mjs    本机真实目录只读审计脚本
```

## 安装

### 从插件市场或 GitHub 安装

上架后可在 DSH 插件市场搜索 “Skill Hub”。也可以直接从 GitHub 源码安装：

```bash
dsh plugin add github:A-0lie9-Z/dsh-skill-hub
```

安装完成后**完全退出并重新启动** DeepSeek Harness：宿主模块、客户端壳与 bundle
patch 都在进程启动时加载，仅刷新网页不够。重启后左侧边栏会出现 “Skill Hub” 图标。

插件只读取本机 Skill 目录并在面板中展示，扫描不访问任何网络 API；安装、转移、
卸载等写操作也只落在已扫描的 Skill 根目录内。

### 从源码开发

如果要在本机改代码：

1. 把仓库放到稳定、无空格、与 profile 同盘的位置，例如
   `~/.dsh/local-plugins/dsh-skill-hub`。
2. 在 profile 的 `package.json` 中声明 `link:` 依赖，并把包名加入
   `dsh.profile.bundles`：

   ```json
   {
     "dependencies": {
       "dsh-skill-hub": "link:../../local-plugins/dsh-skill-hub"
     },
     "dsh": { "profile": { "bundles": ["...已有项...", "dsh-skill-hub"] } }
   }
   ```

   `link:` 让 pnpm 生成指向本地目录的符号链接，不会去 registry 查询同名包，
   也不会在下次安装时把它当作多余目录清掉。

3. 在 profile 目录执行 DSH 自带 pnpm（下面以 `desktop` profile 为例，
   把路径里的 `desktop` 换成你的 profile 名即可）：

   ```powershell
   $node = "$env:USERPROFILE\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe"
   $pnpm = "$env:USERPROFILE\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\pnpm\bin\pnpm.mjs"
   & $node $pnpm install --ignore-scripts --dir "$env:USERPROFILE\.dsh\profiles\desktop"
   ```

   成功后 `node_modules/dsh-skill-hub` 是指向 `local-plugins/dsh-skill-hub` 的
   符号链接，lockfile 只新增该 link 条目。

4. 重启 DSH。

### 更新

覆盖 `local-plugins/dsh-skill-hub` 中的文件后重启即可，`link:` 目标不变，
不需要重复 `pnpm install`。新增或重命名文件时同样整目录覆盖。

## 生效方式

- 首次安装 / 修改宿主侧 `index.js`、`lib/*.js`、`cordis.patch.yml`：
  **需要重启 DSH**。
- 仅修改 `client.js` 后，若本机正在运行 `pnpm run dev:web` 且客户端插件处于
  HMR 监听中，会热更新；否则同样需要重启。
- 重启后打开左侧 “Skill Hub” 图标即可；面板激活时自动扫描一次。

## 自定义来源

面板“来源”行右侧的“管理来源”可以添加/移除来源目录。按优先级合并以下来源，
均支持 `~` 展开，自动去重：

1. 插件配置 `config.customSkillDirs`（在 profile 的 plugin 配置中，只读兼容）
2. `~/.dsh/skill-hub.json` 的 `customSources`（面板写入，形如
   `{ "version": 1, "customSources": [{ "path": "D:\\skills", "label": "我的技能" }] }`）
3. DSH 活目录（`ctx.skills.snapshot()`）中 `source: "custom"` 的父目录

旧版本的 `{ "customSkillDirs": [...] }` 会在下次保存时自动迁移为 `customSources`。
配置文件是插件唯一的写入对象；删除来源不会动目录里的任何文件。

## 可调用性判定

- 优先使用当前会话的 skill 目录（按 live Agent 调用 `presets.serviceFor(agent, 'skills')`
  得到 preset 作用域服务，再 `list({cwd, scope: agent})`，与 `/` 菜单同一路径；兼容
  `snapshot()`）做 realpath 路径匹配；路径对不上时，仅当条目名字在目录中唯一且该 Skill
  位于 DSH 扫描根目录时才允许按名称兜底，第三方目录中的同名 Skill 不会被误判为可调用；
- 目录里找不到但位于 DSH 扫描根目录的 Skill，回退为“扫描根 + invocation”判定
  （`callable-inferred` / `user-only-inferred` / `model-only-inferred`）。DSH 自身扫描
  `<projectRoot>/.dsh/skills`、`<projectRoot>/.agents/skills`、`~/.dsh/skills`、
  `~/.agents/skills` 与 `customSkillDirs`，因此 `.agents/skills` 中的共享 Skill 必须为绿点，
  不能因为会话目录快照缺条目就误判；
- 项目根按 DSH 的规则取“最近包含 `.git` 的祖先目录”，没有则用当前目录；
- 目录中只存在于会话 preset、没有磁盘目录的条目（如 `brainstorming`）会以“会话内置”
  行补全，因此面板计数与 `/` 菜单一致；
- `disable-model-invocation: true` → 仅用户可调用；
  `user-invocable: false` → 仅模型可调用；两者都关 → 灰点不可调用；
- 只存在于 Trae / WorkBuddy 目录、又没有被 symlink 链入 DSH 根目录的 Skill → 灰点。

## 路由

- `GET /skill-hub/skills[?refresh=1]` → 清单 JSON（带 `no-store`；含 `taxonomy`
  （每项带 `tone`）、`trash`、`customSources`、可写 `roots`、`stats.sessionOnly`、
  `catalog`（`mode/scope/agents/samples`，便于诊断会话目录来源）、每个 Skill 的
  `typeKey/typeLabel/typeSource`、`callable/reasonKey/catalogKey`、路径级 `writable`）
- `POST /skill-hub/open` `{ "url": "https://www.skills.sh/" }` → 系统浏览器打开；
  仅允许 skills.sh 与 dshplugin.store 的 https 链接
- `POST /skill-hub/sources` `{ "path": "...", "label": "..." }` → 添加/改标签来源
- `POST /skill-hub/sources/remove` `{ "path": "..." }` → 移除来源
- `POST /skill-hub/install` `{ mode: "local"|"git", source|gitUrl, subdir?, targetRoot, name?, overwrite? }`
- `POST /skill-hub/transfer` `{ path, targetRoot, mode: "copy"|"move", name?, overwrite? }`
- `POST /skill-hub/uninstall` `{ path }` → 移入回收站，返回 `trashed`
- `POST /skill-hub/trash/restore` `{ id }` → 恢复到原始路径（原路径存在时 409）
- `POST /skill-hub/trash/empty` `{ confirm: true }` → 永久清空回收站

这些路由都走 `ctx.get('connection').requestRejection({headers})` 鉴权，请求体上限
4 KB；五个管理路由共用一条串行队列，失败时返回 `{ error }`（Git 多候选目录时附
`candidates`），成功后清空清单缓存，前端重新扫描。

## 本地验证

```powershell
cd path/to/skill-hub
node --test test\*.test.mjs      # 53 项：解析、扫描、分类、配置、判定、路由、管理
node test\live-scan.mjs          # 只读打印本机真实 Skill 清单
```

`live-scan` 会显示来源/层级统计、每个 Skill 的路径与别名数，以及 DSH 可见根目录。

## 已知限制

- DSH 核心配置位于 `app.asar`，本插件无法直接读取其 `customSkillDirs` 字段，
  因此改为合并插件配置、`skill-hub.json` 与活目录三种来源。
- DSH 的 skill 服务是按会话 cwd 解析的；面板没有会话参数，宿主侧取
  `workingDirectory.defaultDirectory` 与当前 sessions 的 cwd 作为项目根（上限 8 个），
  再用 `ctx.get('skills').list({cwd, scope})` 汇总会话目录；`catalog.samples` 会列出
  实际采用的口径，便于排查“面板与 `/` 菜单不一致”。
- 会话内置条目没有本地目录，因此只提供只读展示，不出现安装/转移/卸载操作。
- 未声明的 `node_modules` 目录会被启动时的 pnpm install 清理；请始终保留 profile
  `dependencies` 中的 `link:` 依赖（见上文安装步骤）。
- Git 安装依赖本机 `git`（PATH 或 Windows 默认安装位置）；没有 git 时请用本地目录。
  回收站位于 `~/.dsh/skill-hub-trash`，清空后才真正删除；恢复要求原路径为空。

## License

[MIT](LICENSE)
