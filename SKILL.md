---
name: skill-hub
description: >-
  Inspect every Agent Skill installed on this machine (DSH project/user roots,
  .agents shared ecosystem, Trae, WorkBuddy, OpenClaw, Claude Code, Codex, Gemini,
  Cursor, custom dirs), classify it into a small skill taxonomy, and report
  installation source plus whether it is callable in the current DSH session.
  Use when the user asks what skills are installed, where a skill came from,
  which skills DSH can currently invoke, to audit symlinked/duplicated skills,
  or to install, share (copy/move into .agents/skills) or uninstall a skill
  through a recoverable trash instead of deleting it.
---

# Skill Hub

本 Skill 描述如何使用 Skill Hub 插件做本机 Skill 盘点。插件本身是一个 DSH
侧边栏面板，宿主侧负责扫描，客户端只负责展示；扫描全程本地完成，不访问网络。

## 何时使用

- “本机装了哪些 Skill？分别来自哪里？”
- “当前 DSH 会话能调用哪些 Skill？”
- “Trae / WorkBuddy 的 Skill 有没有被 DSH 看到？”
- “为什么这个 Skill 在 DSH 里是灰的？”

## 使用步骤

1. 确认插件已安装并在 DSH 中启用（profile `~/.dsh/profiles/desktop` 的
   `dsh.profile.bundles` 含 `dsh-skill-hub`），必要时重启 DSH。
2. 在左侧边栏点击 “Skill Hub” 图标，面板激活时会自动扫描一次；
   目录内容变化后点右上角“刷新”。
3. 顶部筛选卡片有两行 tab：第一行按安装来源过滤（每个 tab 带来源色点），第二行按
   类型过滤；汇总行右侧的“只看可调用”按钮用于只看当前 DSH 可调用的 Skill。
4. 类型优先取 frontmatter 的 category / type / tags，缺失时按名称与描述关键词
   归入 11 个类别；技能以固定高度卡片展示，操作按钮常驻卡片底部。
5. 单击卡片时右侧常驻详情栏显示完整路径、symlink 目标与调用权限，再次点击同一卡片
   取消；悬停不触发，键盘聚焦后按 Enter/空格同样切换。详情栏不会压住其他卡片（窄宽度
   下会移到列表上方）。“转为共享 / 转移 / 卸载”无需展开即可使用；工具栏“＋ 安装”支持
   本地目录与 https Git 仓库，“回收站”可恢复或清空。卸载只把目录移入回收站，不直接删除。

## 只读审计（无需打开 GUI）

在插件源码目录运行：

```powershell
node test/live-scan.mjs [projectDir ...]
```

输出包含：按来源/层级统计、每个 Skill 的绝对路径与别名数量、invocation 标志、
以及 DSH 可见根目录的命中情况。该脚本只读，不会修改任何 Skill 文件。

## 判定口径

- 以当前会话的 skill 目录为准（与聊天输入框 `/` 菜单同一条路径：对每个 live Agent
  先取 `presets.serviceFor(agent, 'skills')`，再 `list({ cwd, scope: agent })`）：
  优先路径 realpath 匹配；路径不同时只有“名字在目录中唯一 + 位于 DSH 扫描根目录”
  才按名称兜底，第三方目录中的同名副本不会被误判。
- DSH 原生扫描根（`<projectRoot>/.dsh/skills`、`<projectRoot>/.agents/skills`、
  `~/.dsh/skills`、`~/.agents/skills`、`customSkillDirs`）中的 Skill 即使会话目录
  快照没有列出，也按 invocation 判为可调用（reason `*-inferred`）；项目根按“最近
  含 `.git` 的祖先”解析，与 DSH 一致。
- 绿色圆点：位于 DSH 扫描根，且至少一种调用方式开启。
- 灰点：两个 invocation 字段均为 false，或完全不在 DSH 扫描范围内（例如仅 Trae /
  WorkBuddy 安装、且没有 symlink 链入 DSH 路径）。
- “仅用户可调用” = `user-invocable: true` 且 `disable-model-invocation: true`；
  “仅模型可调用” = 反之。
- 只存在于会话 preset、没有磁盘目录的 Skill 会以“会话内置”来源补全，显示为可调用，
  只读且不出现管理按钮；这类行让面板计数与 `/` 菜单一致。
- 配色只做一处强调：来源 chip 与卡片左色条同色，标题用主题前景色，分类不再染色；
  可调用卡片浅绿底，不可调用卡片降低不透明度。
- 同一物理目录经多个目录链接出现时按 realpath 去重，详情列出全部可见路径。

## 边界

- 扫描与展示是只读的；写入操作只有四类，且都在面板里经过确认对话框：安装（本地目录
  或 https Git 仓库浅克隆）、转移/共享（复制或移动）、卸载（移入回收站）、回收入口。
- 不提供直接删除：卸载先把目录移到 `~/.dsh/skill-hub-trash`，可在“回收站”恢复；
  “清空回收站”需要在按钮上二次确认后才永久删除。
- 写入只允许落在已扫描的 Skill 根目录下，路径做 realpath 校验，拒绝遍历与根目录外目标；
  symlink 卸载只移除链接，不动真实目标。
- 不编辑任何 SKILL.md；不轮询：仅插件激活、用户点击“刷新”、来源或 Skill 变更时扫描。
- 外部跳转只允许 skills.sh 与 dshplugin.store（系统默认浏览器打开）；只有显式发起 Git
  安装时才会联网克隆。
