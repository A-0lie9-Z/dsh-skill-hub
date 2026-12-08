/**
 * dsh-skill-hub — browser half.
 *
 * Registers one sidebar icon (`sidebar.panellist`) and the matching main panel
 * (`main`, key = the same id). The panel renders the inventory served by the
 * host half as a filter card (install source tabs + skill type tabs) on top of
 * a responsive grid of skill cards.
 *
 * Read-only scanning plus a small, fully confirmed management layer: install a
 * skill from a local folder or https Git repo, copy/move a visible skill into
 * a writable skill root (for example to share it with other agents), and move
 * a skill into ~/.dsh/skill-hub-trash (recoverable) instead of deleting it.
 * Skill files are only touched through the host routes, behind a confirmation
 * dialog; the panel never edits a SKILL.md in place.
 *
 * @module dsh-skill-hub/client
 */

window.__ModuleLoader__.load({
  id: 'dsh-skill-hub',
  factory: (require) => {
    var module = { exports: {} };
    var exports = module.exports;
    Object.defineProperty(exports, Symbol.toStringTag, { value: 'Module' });

    var React = require('react');
    var useState = React.useState;
    var useEffect = React.useEffect;
    var useMemo = React.useMemo;
    var useCallback = React.useCallback;
    var useRef = React.useRef;

    var PANEL_ID = 'skill-hub';
    var CSS_TAG = 'dsh-skill-hub-css';
    var SKILLS_ROUTE = '/skill-hub/skills';
    var OPEN_ROUTE = '/skill-hub/open';
    var SOURCES_ROUTE = '/skill-hub/sources';
    var SOURCES_REMOVE_ROUTE = '/skill-hub/sources/remove';
    var INSTALL_ROUTE = '/skill-hub/install';
    var TRANSFER_ROUTE = '/skill-hub/transfer';
    var UNINSTALL_ROUTE = '/skill-hub/uninstall';
    var TRASH_RESTORE_ROUTE = '/skill-hub/trash/restore';
    var TRASH_EMPTY_ROUTE = '/skill-hub/trash/empty';
    var SKILLS_SH_URL = 'https://www.skills.sh/';
    var MARKET_URL = 'https://www.dshplugin.store/';
    var ALL = '__all__';

    var LEVEL_LABEL = {
      project: '项目级',
      user: '用户级',
      shared: '共享生态',
      trae: 'Trae',
      workbuddy: 'WorkBuddy',
      openclaw: 'OpenClaw',
      claude: 'Claude Code',
      codex: 'Codex',
      gemini: 'Gemini',
      cursor: 'Cursor',
      custom: '自定义目录',
      session: '会话内置',
    };

    // One muted hue per install source; the tabs, the pills and the card
    // accent all read from this table so the colour always means "source".
    var ORIGIN_COLORS = {
      'dsh-native': '#6d8fb8',
      agents: '#6f9c85',
      trae: '#9a86c2',
      workbuddy: '#bf8c5f',
      openclaw: '#a98f77',
      claude: '#b98c6d',
      codex: '#7c9aa8',
      gemini: '#a3a06b',
      cursor: '#8d8f99',
      custom: '#a08ba9',
      session: '#7f8ea6',
      unknown: '#94a3b8',
    };

    function originColor(origin) {
      return ORIGIN_COLORS[origin] || ORIGIN_COLORS.unknown;
    }

    var REASON_TEXT = {
      callable: '当前 DSH 会话可调用（model 与 user 均可调用）',
      'model-only': '仅模型可调用（frontmatter: user-invocable=false）',
      'user-only': '仅用户可调用（frontmatter: disable-model-invocation=true）',
      disabled: '不可调用：model 与 user invocation 均被 frontmatter 关闭',
      'not-in-catalog': '当前 DSH 会话未加载此 Skill（不在 DSH 扫描/可加载范围）',
      'not-dsh-scanned': '不在 DSH 扫描目录，且未通过 symlink 链入 DSH 路径',
      'callable-inferred': '位于 DSH 原生扫描根目录，按 invocation 推断可调用（会话目录未列出该条目）',
      'model-only-inferred': '位于 DSH 原生扫描根目录，按 invocation 推断：仅模型可调用',
      'user-only-inferred': '位于 DSH 原生扫描根目录，按 invocation 推断：仅用户可调用',
    };

    var CSS = [
      '.sh-root{',
      '  --sh-bg:var(--dsw-alias-bg-base,#ffffff);',
      '  --sh-layer:var(--dsw-alias-bg-layer-1,#f7f8fa);',
      '  --sh-layer-2:var(--dsw-alias-bg-layer-2,#eef1f5);',
      '  --sh-border:var(--dsw-alias-border-l1,rgba(15,23,42,.12));',
      '  --sh-border-2:var(--dsw-alias-border-l2,rgba(15,23,42,.22));',
      '  --sh-text:var(--dsw-alias-label-primary,#0f172a);',
      '  --sh-text-2:var(--dsw-alias-label-secondary,#64748b);',
      '  --sh-brand:var(--dsw-alias-brand-primary,#2563eb);',
      '  --sh-success:var(--dsw-alias-state-success-primary,#16a34a);',
      '  --sh-warn:var(--dsw-alias-state-warn-primary,#d97706);',
      '  --sh-idle:var(--dsw-alias-state-idle-primary,#94a3b8);',
      '  width:100%;height:100%;box-sizing:border-box;display:flex;flex-direction:column;overflow:hidden;min-height:0;',
      '  padding:20px 24px 28px;background:var(--sh-bg);color:var(--sh-text);',
      '  font-family:ui-sans-serif,system-ui,-apple-system,"Segoe UI","Microsoft YaHei",sans-serif;',
      '}',
      '.sh-header{display:flex;align-items:center;gap:8px;margin:0 0 14px;flex-wrap:wrap;flex:none;}',
      '.sh-title{font-size:16px;font-weight:650;letter-spacing:.01em;margin:0;}',
      '.sh-title-badge{font-size:11px;font-weight:600;color:var(--sh-text-2);border:1px solid var(--sh-border);',
      '  border-radius:999px;padding:1px 8px;background:var(--sh-layer);}',
      '.sh-spacer{flex:1;}',
      '.sh-btn{display:inline-flex;align-items:center;gap:6px;border:1px solid var(--sh-border);',
      '  background:var(--sh-layer);color:var(--sh-text);border-radius:7px;padding:5px 11px;font-size:12px;',
      '  font-weight:500;cursor:pointer;font-family:inherit;white-space:nowrap;transition:border-color .15s,color .15s;}',
      '.sh-btn:hover:not(:disabled){border-color:var(--sh-brand);color:var(--sh-brand);}',
      '.sh-btn:disabled{opacity:.55;cursor:default;}',
      '.sh-btn.primary{background:var(--sh-brand);border-color:var(--sh-brand);color:#fff;font-weight:600;}',
      '.sh-btn.primary:hover:not(:disabled){filter:brightness(1.08);color:#fff;}',
      '.sh-btn.ghost{background:transparent;color:var(--sh-text-2);}',
      '.sh-btn.tiny{padding:3px 8px;font-size:11px;border-radius:6px;}',
      '.sh-spin{width:11px;height:11px;border-radius:50%;border:1.5px solid currentColor;',
      '  border-top-color:transparent;animation:sh-spin .7s linear infinite;display:inline-block;}',
      '@keyframes sh-spin{to{transform:rotate(360deg)}}',
      '.sh-card-summary{display:flex;align-items:center;gap:8px;flex-wrap:wrap;width:100%;box-sizing:border-box;text-align:left;',
      '  border:0;background:transparent;color:var(--sh-text-2);border-radius:6px;padding:2px 4px 8px;',
      '  font-size:12px;cursor:pointer;font-family:inherit;}',
      '.sh-card-summary:hover{color:var(--sh-text);}',
      '.sh-card-summary strong{color:var(--sh-text);font-weight:700;}',
      '.sh-card-summary .sh-green{color:var(--sh-success);font-weight:700;}',
      '.sh-summary-note{margin-left:auto;font-size:10.5px;color:var(--sh-text-2);opacity:.7;}',
      '.sh-filter-card{border:1px solid var(--sh-border);background:linear-gradient(135deg,color-mix(in srgb,var(--sh-brand) 5%,var(--sh-layer)),var(--sh-layer) 60%);border-radius:12px;',
      '  padding:12px 14px;margin:0 0 16px;box-sizing:border-box;flex:none;}',
      '.sh-filter-row{display:flex;align-items:center;gap:10px;min-height:30px;}',
      '.sh-filter-row + .sh-filter-row{margin-top:6px;padding-top:6px;border-top:1px dashed var(--sh-border);}',
      '.sh-filter-label{flex:none;width:30px;font-size:11px;font-weight:600;color:var(--sh-text-2);letter-spacing:.04em;}',
      '.sh-tabs{display:flex;align-items:center;gap:4px;flex:1;min-width:0;overflow-x:auto;padding:1px 0;scrollbar-width:thin;}',
      '.sh-tabs::-webkit-scrollbar{height:4px;}',
      '.sh-tab{display:inline-flex;align-items:center;gap:4px;flex:none;border:1px solid transparent;',
      '  background:transparent;color:var(--sh-text-2);border-radius:999px;padding:3px 10px;font-size:11.5px;',
      '  font-weight:500;cursor:pointer;font-family:inherit;white-space:nowrap;transition:background .12s,color .12s;}',
      '.sh-tab:hover{background:var(--sh-layer-2);color:var(--sh-text);}',
      '.sh-tab.active{background:color-mix(in srgb,var(--sh-src,var(--sh-brand)) 13%,transparent);color:var(--sh-src,var(--sh-brand));font-weight:650;}',
      '.sh-tab .sh-tab-count{font-size:10px;opacity:.62;font-weight:600;}',
      '.sh-tab.zero{opacity:.45;}',
      '.sh-manage{margin-top:8px;padding-top:8px;border-top:1px dashed var(--sh-border);display:flex;flex-direction:column;gap:7px;}',
      '.sh-manage-row{display:flex;align-items:center;gap:6px;font-size:11px;color:var(--sh-text-2);flex-wrap:wrap;}',
      '.sh-manage-row code{font-family:ui-monospace,Consolas,monospace;font-size:10.5px;color:var(--sh-text);',
      '  overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:52%;}',
      '.sh-manage-row .sh-manage-label{font-weight:600;color:var(--sh-text);}',
      '.sh-input{border:1px solid var(--sh-border);background:var(--sh-bg);color:var(--sh-text);border-radius:7px;',
      '  padding:4px 8px;font-size:11.5px;font-family:inherit;min-width:0;}',
      '.sh-input:focus{outline:none;border-color:var(--sh-brand);}',
      '.sh-input.path{flex:1;min-width:160px;}',
      '.sh-input.label{width:110px;}',
      '.sh-manage-error{font-size:11px;color:var(--sh-warn);}',
      '.sh-body{flex:1 1 auto;min-height:0;display:flex;flex-direction:column;overflow:auto;}',
      '.sh-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,248px),1fr));gap:10px;align-items:start;}',
      '.sh-skill-card{border:1px solid var(--sh-border);background:var(--sh-layer);border-radius:10px;',
      '  padding:11px 13px;cursor:pointer;display:flex;flex-direction:column;gap:5px;box-sizing:border-box;',
      '  height:160px;overflow:hidden;',
      '  transition:border-color .15s,background .15s;}',
      '.sh-skill-card:hover{border-color:var(--sh-border-2);}',
      '.sh-skill-card:focus-visible{outline:2px solid color-mix(in srgb,var(--sh-brand) 55%,transparent);outline-offset:1px;}',
      '.sh-skill-head{display:flex;align-items:center;gap:7px;min-width:0;}',
      '.sh-dot{width:7px;height:7px;border-radius:50%;flex:none;background:var(--sh-idle);}',
      '.sh-dot.ok{background:var(--sh-success);}',
      '.sh-skill-name{font-size:13px;font-weight:600;color:var(--sh-text);overflow:hidden;',
      '  text-overflow:ellipsis;white-space:nowrap;flex:1;min-width:0;}',
      '.sh-invoke{font-size:9.5px;color:var(--sh-text-2);border:1px dashed var(--sh-border);',
      '  border-radius:5px;padding:1px 5px;white-space:nowrap;flex:none;}',
      '.sh-skill-desc{font-size:11.5px;line-height:1.5;color:var(--sh-text-2);margin:0;',
      '  display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;word-break:break-word;}',
      '.sh-skill-foot{display:flex;align-items:center;gap:5px;flex-wrap:wrap;margin-top:2px;}',
      '.sh-pill{display:inline-flex;align-items:center;font-size:10px;font-weight:600;line-height:1;',
      '  padding:2px 7px;border-radius:999px;white-space:nowrap;letter-spacing:.02em;}',
      '.sh-pill.origin{background:color-mix(in srgb,var(--sh-src,#94a3b8) 16%,transparent);color:var(--sh-src,#64748b);}',
      '.sh-pill.type{background:var(--sh-layer-2);color:var(--sh-text-2);font-weight:500;}',
      '.sh-skill-card{border-left:3px solid var(--sh-src,var(--sh-border-2));}',
      '.sh-skill-card.sh-callable{background:color-mix(in srgb,var(--sh-success) 4%,var(--sh-layer));}',
      '.sh-skill-card.sh-dead{opacity:.58;}',
      '.sh-skill-card.sh-dead .sh-skill-name{font-weight:500;}',
      '.sh-tab .sh-tab-dot{width:6px;height:6px;border-radius:50%;flex:none;margin-right:5px;}',
      '.sh-skill-path{font-size:10px;color:var(--sh-text-2);opacity:.72;font-family:ui-monospace,Consolas,monospace;',
      '  white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:100%;}',
      '.sh-skill-detail{margin-top:4px;padding-top:7px;border-top:1px dashed var(--sh-border);',
      '  display:flex;flex-direction:column;gap:4px;font-size:11px;color:var(--sh-text-2);word-break:break-all;}',
      '.sh-skill-detail b{color:var(--sh-text);font-weight:600;}',
      '.sh-skill-detail code{font-family:ui-monospace,Consolas,monospace;font-size:10.5px;color:var(--sh-text);}',
      '.sh-detail-list{margin:0;padding:0 0 0 14px;display:flex;flex-direction:column;gap:3px;}',
      '.sh-empty{border:1px dashed var(--sh-border);border-radius:10px;padding:22px;color:var(--sh-text-2);',
      '  font-size:12px;line-height:1.7;}',
      '.sh-roots{margin:8px 0 0;padding:0;list-style:none;display:flex;flex-direction:column;gap:3px;}',
      '.sh-roots code{font-size:10.5px;font-family:ui-monospace,Consolas,monospace;color:var(--sh-text);}',
      '.sh-error{border:1px solid color-mix(in srgb,var(--sh-warn) 40%,transparent);',
      '  background:color-mix(in srgb,var(--sh-warn) 8%,transparent);border-radius:10px;padding:18px;',
      '  font-size:12px;line-height:1.6;color:var(--sh-text);}',
      '.sh-callable-toggle{display:inline-flex;align-items:center;gap:5px;border:1px solid var(--sh-border);',
      '  background:var(--sh-bg);color:var(--sh-text-2);border-radius:999px;padding:2px 9px 2px 6px;font-size:11px;',
      '  cursor:pointer;font-family:inherit;transition:all .15s;flex:none;}',
      '.sh-callable-toggle:hover{border-color:var(--sh-success);color:var(--sh-success);}',
      '.sh-callable-toggle.on{background:color-mix(in srgb,var(--sh-success) 13%,transparent);',
      '  border-color:color-mix(in srgb,var(--sh-success) 45%,transparent);color:var(--sh-success);font-weight:600;}',
      '.sh-callable-toggle .sh-dot.ok{background:var(--sh-success);}',
      '.sh-actions{display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin-top:auto;padding-top:7px;',
      '  border-top:1px dashed var(--sh-border);}',
      '.sh-actions .sh-spacer{flex:1;}',
      '.sh-actions .sh-btn.tiny{padding:2px 7px;font-size:10.5px;}',
      '.sh-session-note{margin-top:auto;padding-top:7px;border-top:1px dashed var(--sh-border);',
      '  font-size:10.5px;color:var(--sh-text-2);opacity:.85;}',
      '.sh-layout{display:grid;grid-template-columns:minmax(0,1fr) 300px;grid-template-rows:minmax(0,1fr);gap:16px;align-items:stretch;flex:1;min-height:0;overflow:hidden;}',
      '.sh-list{min-height:0;overflow-y:auto;overscroll-behavior:contain;padding-right:4px;scrollbar-gutter:stable;}',
      '.sh-inspector{box-sizing:border-box;border:1px solid var(--sh-border);',
      '  background:var(--sh-layer);border-radius:10px;padding:12px 13px;display:flex;flex-direction:column;gap:7px;',
      '  font-size:11px;line-height:1.55;color:var(--sh-text-2);height:100%;min-height:0;overflow-y:auto;',
      '  word-break:break-word;}',
      '.sh-inspector .sh-tip-title{font-size:13px;font-weight:650;color:var(--sh-text);margin:0;}',
      '.sh-inspector b{color:var(--sh-text);font-weight:600;}',
      '.sh-inspector code{font-family:ui-monospace,Consolas,monospace;font-size:10.5px;color:var(--sh-text);',
      '  word-break:break-all;}',
      '.sh-inspector .sh-inspector-empty{color:var(--sh-text-2);opacity:.75;}',
      '.sh-skill-card.sh-inspecting{border-color:var(--sh-brand);',
      '  box-shadow:0 0 0 1px color-mix(in srgb,var(--sh-brand) 45%,transparent);}',
      '@media (max-width:860px){.sh-layout{display:flex;flex-direction:column;}',
      '  .sh-list{flex:1 1 auto;}',
      '  .sh-inspector{order:2;flex:none;height:auto;max-height:36vh;overflow-y:auto;}}',
      '.sh-btn.danger{color:var(--sh-warn);border-color:color-mix(in srgb,var(--sh-warn) 35%,var(--sh-border));}',
      '.sh-btn.danger:hover:not(:disabled){background:color-mix(in srgb,var(--sh-warn) 10%,transparent);border-color:var(--sh-warn);color:var(--sh-warn);}',
      '.sh-modal-backdrop{position:fixed;inset:0;z-index:60;background:rgba(15,23,42,.42);display:flex;',
      '  align-items:flex-start;justify-content:center;padding:8vh 16px 16px;overflow:auto;}',
      '.sh-modal{width:min(100%,520px);background:var(--sh-bg);color:var(--sh-text);border:1px solid var(--sh-border-2);',
      '  border-radius:14px;box-shadow:0 24px 60px rgba(15,23,42,.28);box-sizing:border-box;overflow:hidden;}',
      '.sh-modal-head{display:flex;align-items:center;gap:8px;padding:13px 16px;border-bottom:1px solid var(--sh-border);}',
      '.sh-modal-title{font-size:14px;font-weight:650;margin:0;}',
      '.sh-modal-close{margin-left:auto;border:0;background:transparent;color:var(--sh-text-2);font-size:16px;',
      '  cursor:pointer;padding:2px 6px;border-radius:6px;line-height:1;}',
      '.sh-modal-close:hover{background:var(--sh-layer-2);color:var(--sh-text);}',
      '.sh-modal-body{padding:14px 16px;display:flex;flex-direction:column;gap:11px;max-height:62vh;overflow:auto;}',
      '.sh-modal-foot{display:flex;align-items:center;gap:7px;justify-content:flex-end;padding:11px 16px;',
      '  border-top:1px solid var(--sh-border);background:var(--sh-layer);}',
      '.sh-field{display:flex;flex-direction:column;gap:5px;font-size:12px;color:var(--sh-text-2);}',
      '.sh-field > span{font-weight:600;color:var(--sh-text);font-size:11.5px;}',
      '.sh-field .sh-input,.sh-field .sh-select{width:100%;box-sizing:border-box;padding:6px 9px;font-size:12px;border-radius:7px;}',
      '.sh-select{border:1px solid var(--sh-border);background:var(--sh-bg);color:var(--sh-text);font-family:inherit;}',
      '.sh-seg{display:inline-flex;border:1px solid var(--sh-border);border-radius:8px;overflow:hidden;background:var(--sh-bg);}',
      '.sh-seg button{border:0;background:transparent;color:var(--sh-text-2);padding:5px 12px;font-size:11.5px;',
      '  cursor:pointer;font-family:inherit;}',
      '.sh-seg button + button{border-left:1px solid var(--sh-border);}',
      '.sh-seg button.on{background:color-mix(in srgb,var(--sh-brand) 12%,transparent);color:var(--sh-brand);font-weight:600;}',
      '.sh-hint{font-size:11px;line-height:1.55;color:var(--sh-text-2);}',
      '.sh-hint code{font-family:ui-monospace,Consolas,monospace;font-size:10.5px;color:var(--sh-text);}',
      '.sh-check{display:flex;align-items:flex-start;gap:7px;font-size:11.5px;color:var(--sh-text-2);line-height:1.5;cursor:pointer;}',
      '.sh-check input{margin:2px 0 0;accent-color:var(--sh-brand);}',
      '.sh-modal-error{border:1px solid color-mix(in srgb,var(--sh-warn) 40%,transparent);background:color-mix(in srgb,var(--sh-warn) 8%,transparent);',
      '  border-radius:8px;padding:8px 10px;font-size:11.5px;color:var(--sh-text);line-height:1.5;word-break:break-word;}',
      '.sh-candidates{margin:0;padding-left:16px;font-size:11.5px;color:var(--sh-text-2);line-height:1.6;}',
      '.sh-trash-list{display:flex;flex-direction:column;gap:6px;}',
      '.sh-trash-row{display:flex;align-items:center;gap:8px;border:1px solid var(--sh-border);border-radius:8px;',
      '  padding:7px 9px;background:var(--sh-layer);font-size:11.5px;}',
      '.sh-trash-row .sh-trash-main{flex:1;min-width:0;display:flex;flex-direction:column;gap:2px;}',
      '.sh-trash-row b{font-size:12px;font-weight:600;color:var(--sh-text);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}',
      '.sh-trash-row code{font-family:ui-monospace,Consolas,monospace;font-size:10px;color:var(--sh-text-2);',
      '  overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}',
      '.sh-toast{position:fixed;left:50%;bottom:22px;transform:translateX(-50%);z-index:70;max-width:min(90vw,560px);',
      '  border:1px solid color-mix(in srgb,var(--sh-success) 40%,var(--sh-border));background:var(--sh-bg);color:var(--sh-text);',
      '  border-radius:10px;padding:8px 14px;font-size:12px;box-shadow:0 10px 30px rgba(15,23,42,.18);',
      '  display:flex;align-items:center;gap:8px;}',
      '.sh-toast.bad{border-color:color-mix(in srgb,var(--sh-warn) 45%,var(--sh-border));}',
      '.sh-meta{flex:none;margin-top:16px;font-size:10.5px;color:var(--sh-text-2);display:flex;gap:12px;flex-wrap:wrap;}',
    ].join('\n');

    function ensureCss() {
      if (typeof document === 'undefined') return;
      if (document.getElementById(CSS_TAG)) return;
      var style = document.createElement('style');
      style.id = CSS_TAG;
      style.textContent = CSS;
      document.head.appendChild(style);
    }

    function h(tag, props) {
      var args = Array.prototype.slice.call(arguments, 2);
      return React.createElement.apply(React, [tag, props].concat(args));
    }

    function abbreviatePath(target) {
      if (!target) return '';
      var text = String(target);
      text = text.replace(/^[A-Za-z]:\\Users\\[^\\]+/i, '~');
      if (/^\/Users\/[^/]+/.test(text)) text = text.replace(/^\/Users\/[^/]+/, '~');
      if (/^\/home\/[^/]+/.test(text)) text = text.replace(/^\/home\/[^/]+/, '~');
      if (text.length <= 46) return text;
      var parts = text.split(/[\\/]/);
      if (parts.length <= 3) return text.slice(0, 22) + '…' + text.slice(-20);
      return parts[0] + '/…/' + parts.slice(-2).join('/');
    }

    function reasonText(skill) {
      return REASON_TEXT[skill.reasonKey] || skill.reasonKey || '状态未知';
    }

    function originTabKey(skill) {
      return skill.origin || 'unknown';
    }

    async function requestInventory(force) {
      var response = await fetch(SKILLS_ROUTE + (force ? '?refresh=1' : ''), {
        headers: { accept: 'application/json' },
        cache: 'no-store',
      });
      if (!response.ok) throw new Error('HTTP ' + response.status);
      var payload = await response.json();
      if (!payload || !Array.isArray(payload.skills)) throw new Error('malformed inventory payload');
      return payload;
    }

    async function postJson(route, body) {
      var response = await fetch(route, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      var payload = null;
      try {
        payload = await response.json();
      } catch {
        payload = null;
      }
      if (!response.ok) throw new Error((payload && payload.error) || 'HTTP ' + response.status);
      return payload;
    }

    function useInventory() {
      var [state, setState] = useState({ phase: 'loading', data: null, error: '' });
      var mounted = useRef(true);
      useEffect(function () {
        mounted.current = true;
        return function () {
          mounted.current = false;
        };
      }, []);

      var load = useCallback(
        async function (force) {
          setState(function (prev) {
            return { phase: force ? 'refreshing' : prev.data ? 'refreshing' : 'loading', data: prev.data, error: '' };
          });
          var attempt = 0;
          while (attempt < 3) {
            attempt += 1;
            try {
              var data = await requestInventory(force);
              if (!mounted.current) return;
              setState({ phase: 'ready', data: data, error: '' });
              return;
            } catch (error) {
              if (attempt >= 3) {
                if (!mounted.current) return;
                setState(function (prev) {
                  return {
                    phase: 'error',
                    data: prev.data,
                    error: error && error.message ? error.message : String(error),
                  };
                });
                return;
              }
              await new Promise(function (resolve) {
                setTimeout(resolve, 900 * attempt);
              });
            }
          }
        },
        [],
      );

      useEffect(function () {
        load(false);
      }, [load]);

      return { state: state, reload: load };
    }

    function collectOriginTabs(skills) {
      var counts = new Map();
      for (var i = 0; i < skills.length; i += 1) {
        var skill = skills[i];
        var key = originTabKey(skill);
        var entry = counts.get(key);
        if (!entry) {
          counts.set(key, { key: key, label: skill.originLabel || key, count: 1, color: originColor(key) });
        } else {
          entry.count += 1;
        }
      }
      return Array.from(counts.values());
    }

    function collectTypeTabs(taxonomy, skills) {
      var counts = new Map();
      for (var i = 0; i < skills.length; i += 1) {
        var key = skills[i].typeKey || 'other';
        counts.set(key, (counts.get(key) || 0) + 1);
      }
      var tabs = (taxonomy || []).map(function (entry) {
        return { key: entry.key, label: entry.label, count: counts.get(entry.key) || 0 };
      });
      // A skill classification the panel does not know about still gets a tab.
      for (var off = 0; off < skills.length; off += 1) {
        var extra = skills[off].typeKey;
        if (!extra) continue;
        var known = false;
        for (var t = 0; t < tabs.length; t += 1) {
          if (tabs[t].key === extra) {
            known = true;
            break;
          }
        }
        if (!known) tabs.push({ key: extra, label: skills[off].typeLabel || extra, count: counts.get(extra) || 0 });
      }
      return tabs;
    }

    function FilterTabs(props) {
      var tabs = props.tabs;
      var selected = props.selected;
      var onSelect = props.onSelect;
      return h(
        'div',
        { className: 'sh-tabs', role: 'tablist', 'aria-label': props.ariaLabel },
        h(
          'button',
          {
            type: 'button',
            role: 'tab',
            'aria-selected': selected === ALL,
            className: 'sh-tab' + (selected === ALL ? ' active' : ''),
            onClick: function () {
              onSelect(ALL);
            },
          },
          '全部',
          h('span', { className: 'sh-tab-count' }, String(props.total)),
        ),
        tabs.map(function (tab) {
          return h(
            'button',
            {
              key: tab.key,
              type: 'button',
              role: 'tab',
              'aria-selected': selected === tab.key,
              className: 'sh-tab' + (selected === tab.key ? ' active' : '') + (tab.count === 0 ? ' zero' : ''),
              style: tab.color ? { '--sh-src': tab.color } : undefined,
              title: tab.label + ' · ' + tab.count + ' 个',
              onClick: function () {
                onSelect(tab.key);
              },
            },
            tab.color ? h('span', { className: 'sh-tab-dot', style: { background: tab.color } }) : null,
            tab.label,
            h('span', { className: 'sh-tab-count' }, String(tab.count)),
          );
        }),
      );
    }

    function SourceManager(props) {
      var sources = props.sources || [];
      var [path, setPath] = useState('');
      var [label, setLabel] = useState('');
      var [error, setError] = useState('');
      var [busy, setBusy] = useState(false);

      var submit = async function () {
        if (!path.trim()) {
          setError('请填写目录路径');
          return;
        }
        setBusy(true);
        setError('');
        try {
          await postJson(SOURCES_ROUTE, { path: path.trim(), label: label.trim() });
          setPath('');
          setLabel('');
          await props.onChanged();
        } catch (err) {
          setError(err && err.message ? err.message : String(err));
        } finally {
          setBusy(false);
        }
      };

      var remove = async function (value) {
        setBusy(true);
        setError('');
        try {
          await postJson(SOURCES_REMOVE_ROUTE, { path: value });
          await props.onChanged();
        } catch (err) {
          setError(err && err.message ? err.message : String(err));
        } finally {
          setBusy(false);
        }
      };

      return h(
        'div',
        { className: 'sh-manage' },
        sources.map(function (source) {
          return h(
            'div',
            { className: 'sh-manage-row', key: source.path },
            h('span', { className: 'sh-manage-label' }, source.label || '自定义目录'),
            h('code', { title: source.path }, source.path),
            h(
              'button',
              {
                type: 'button',
                className: 'sh-btn ghost tiny',
                disabled: busy,
                onClick: function () {
                  remove(source.path);
                },
                title: '从来源列表移除（不会删除该目录中的任何文件）',
              },
              '移除',
            ),
          );
        }),
        h(
          'div',
          { className: 'sh-manage-row' },
          h('input', {
            className: 'sh-input path',
            type: 'text',
            placeholder: '添加来源目录，如 ~/.openclaw/skills 或 D:\\skills',
            value: path,
            disabled: busy,
            spellCheck: false,
            onChange: function (event) {
              setPath(event.target.value);
            },
            onKeyDown: function (event) {
              if (event.key === 'Enter') submit();
            },
          }),
          h('input', {
            className: 'sh-input label',
            type: 'text',
            placeholder: '显示名称（可选）',
            value: label,
            disabled: busy,
            maxLength: 40,
            onChange: function (event) {
              setLabel(event.target.value);
            },
            onKeyDown: function (event) {
              if (event.key === 'Enter') submit();
            },
          }),
          h(
            'button',
            {
              type: 'button',
              className: 'sh-btn tiny',
              disabled: busy,
              onClick: submit,
              title: '保存到 ~/.dsh/skill-hub.json（只写配置文件）',
            },
            busy ? h('span', { className: 'sh-spin' }) : '+',
            ' 添加',
          ),
        ),
        error ? h('div', { className: 'sh-manage-error' }, error) : null,
      );
    }

    function Modal(props) {
      return h(
        'div',
        {
          className: 'sh-modal-backdrop',
          role: 'dialog',
          'aria-modal': 'true',
          'aria-label': props.title,
          onMouseDown: function (event) {
            if (event.target === event.currentTarget) props.onClose();
          },
        },
        h(
          'div',
          { className: 'sh-modal' },
          h(
            'div',
            { className: 'sh-modal-head' },
            h('h3', { className: 'sh-modal-title' }, props.title),
            h(
              'button',
              {
                type: 'button',
                className: 'sh-modal-close',
                'aria-label': '关闭',
                onClick: props.onClose,
              },
              '×',
            ),
          ),
          h('div', { className: 'sh-modal-body' }, props.children),
          props.footer ? h('div', { className: 'sh-modal-foot' }, props.footer) : null,
        ),
      );
    }

    function errorText(error) {
      if (!error) return '操作失败';
      return error && error.message ? error.message : String(error);
    }

    function writableRootsOf(data) {
      return (data && Array.isArray(data.roots) ? data.roots : []).filter(function (root) {
        return root && root.writable;
      });
    }

    function rootChoices(roots) {
      return roots.map(function (root) {
        return h('option', { key: root.id || root.root, value: root.root }, (root.label || root.originLabel) + ' · ' + abbreviatePath(root.root));
      });
    }

    function defaultInstallRoot(roots) {
      var preferred = roots.filter(function (root) {
        return root.origin === 'dsh-native' && root.level === 'project';
      });
      if (preferred.length > 0) return preferred[0].root;
      return roots.length > 0 ? roots[0].root : '';
    }

    function defaultShareRoot(roots) {
      var project = roots.filter(function (root) {
        return root.origin === 'agents' && root.level === 'project';
      });
      if (project.length > 0) return project[0].root;
      var user = roots.filter(function (root) {
        return root.origin === 'agents' && root.level === 'user';
      });
      return user.length > 0 ? user[0].root : '';
    }

    function InstallDialog(props) {
      var roots = props.roots;
      var [mode, setMode] = useState('local');
      var [targetRoot, setTargetRoot] = useState(defaultInstallRoot(roots));
      var [source, setSource] = useState('');
      var [gitUrl, setGitUrl] = useState('');
      var [subdir, setSubdir] = useState('');
      var [name, setName] = useState('');
      var [overwrite, setOverwrite] = useState(false);
      var [busy, setBusy] = useState(false);
      var [error, setError] = useState('');
      var [candidates, setCandidates] = useState([]);

      var submit = async function () {
        setBusy(true);
        setError('');
        setCandidates([]);
        try {
          var body = { mode: mode, targetRoot: targetRoot, name: name.trim() || undefined, overwrite: overwrite };
          if (mode === 'git') {
            body.gitUrl = gitUrl.trim();
            body.subdir = subdir.trim() || undefined;
            if (!body.gitUrl) throw new Error('请填写 https Git 仓库地址');
          } else {
            body.source = source.trim();
            if (!body.source) throw new Error('请填写本地 Skill 目录路径（需包含 SKILL.md）');
          }
          if (!body.targetRoot) throw new Error('请选择安装到的目录');
          var result = await postJson(INSTALL_ROUTE, body);
          props.onDone(result, '已安装 ' + ((result.entry && result.entry.name) || 'Skill'));
        } catch (err) {
          setError(errorText(err));
          if (err && Array.isArray(err.candidates)) setCandidates(err.candidates);
        } finally {
          setBusy(false);
        }
      };

      var footer = [
        h(
          'button',
          { key: 'cancel', type: 'button', className: 'sh-btn ghost', disabled: busy, onClick: props.onClose },
          '取消',
        ),
        h(
          'button',
          { key: 'ok', type: 'button', className: 'sh-btn primary', disabled: busy, onClick: submit },
          busy ? h('span', { className: 'sh-spin' }) : null,
          busy ? ' 正在安装…' : '安装',
        ),
      ];

      return h(
        Modal,
        { title: '安装 Skill', onClose: props.onClose, footer: footer },
        h(
          'div',
          { className: 'sh-field' },
          h('span', null, '安装方式'),
          h(
            'div',
            { className: 'sh-seg' },
            h(
              'button',
              { type: 'button', className: mode === 'local' ? 'on' : '', onClick: function () { setMode('local'); } },
              '本地目录',
            ),
            h(
              'button',
              { type: 'button', className: mode === 'git' ? 'on' : '', onClick: function () { setMode('git'); } },
              'https Git 仓库',
            ),
          ),
        ),
        mode === 'local'
          ? h(
              'label',
              { className: 'sh-field' },
              h('span', null, '来源目录'),
              h('input', {
                className: 'sh-input',
                type: 'text',
                placeholder: '例如 D:\\\\skills\\\\my-skill（目录内有 SKILL.md）',
                value: source,
                disabled: busy,
                spellCheck: false,
                onChange: function (event) { setSource(event.target.value); },
              }),
            )
          : h(
              'div',
              { className: 'sh-field' },
              h('span', null, 'Git 仓库'),
              h('input', {
                className: 'sh-input',
                type: 'text',
                placeholder: 'https://github.com/owner/repo.git',
                value: gitUrl,
                disabled: busy,
                spellCheck: false,
                onChange: function (event) { setGitUrl(event.target.value); },
              }),
              h('input', {
                className: 'sh-input',
                type: 'text',
                placeholder: '仓库内子目录（可选，如 skills/foo）',
                value: subdir,
                disabled: busy,
                spellCheck: false,
                onChange: function (event) { setSubdir(event.target.value); },
              }),
            ),
        h(
          'label',
          { className: 'sh-field' },
          h('span', null, '安装到'),
          h('select', {
            className: 'sh-select',
            value: targetRoot,
            disabled: busy,
            onChange: function (event) { setTargetRoot(event.target.value); },
          }, rootChoices(roots)),
        ),
        h(
          'label',
          { className: 'sh-field' },
          h('span', null, '目录名（可选）'),
          h('input', {
            className: 'sh-input',
            type: 'text',
            placeholder: '默认使用 SKILL.md 中的 name',
            value: name,
            disabled: busy,
            maxLength: 80,
            onChange: function (event) { setName(event.target.value); },
          }),
        ),
        h(
          'label',
          { className: 'sh-check' },
          h('input', {
            type: 'checkbox',
            checked: overwrite,
            disabled: busy,
            onChange: function (event) { setOverwrite(event.target.checked); },
          }),
          h('span', null, '目标目录已存在时替换它（旧目录会先移入回收站，可恢复）'),
        ),
        candidates.length > 0
          ? h(
              'div',
              { className: 'sh-field' },
              h('span', null, '仓库内有多个候选目录，请填写子目录后重试：'),
              h('ul', { className: 'sh-candidates' }, candidates.map(function (item) {
                return h('li', { key: item }, h('code', null, item));
              })),
            )
          : null,
        error ? h('div', { className: 'sh-modal-error' }, error) : null,
        h('div', { className: 'sh-hint' }, '安装会把 Skill 复制到所选目录；Git 安装使用浅克隆（深度 1），需要本机git 可用。'),
      );
    }

    function TransferDialog(props) {
      var skill = props.skill;
      var roots = props.roots;
      var [targetRoot, setTargetRoot] = useState(props.defaultTarget || defaultShareRoot(roots));
      var [mode, setMode] = useState('copy');
      var [name, setName] = useState('');
      var [overwrite, setOverwrite] = useState(false);
      var [busy, setBusy] = useState(false);
      var [error, setError] = useState('');

      var primaryPath = skill.paths && skill.paths[0] ? skill.paths[0].path : skill.realPath;

      var submit = async function () {
        setBusy(true);
        setError('');
        try {
          if (!targetRoot) throw new Error('请选择目标目录');
          var result = await postJson(TRANSFER_ROUTE, {
            path: skill.realPath,
            targetRoot: targetRoot,
            mode: mode,
            name: name.trim() || undefined,
            overwrite: overwrite,
          });
          var verb = mode === 'move' ? '已移动到 ' : '已复制到 ';
          props.onDone(result, verb + abbreviatePath(targetRoot));
        } catch (err) {
          setError(errorText(err));
        } finally {
          setBusy(false);
        }
      };

      var footer = [
        h('button', { key: 'cancel', type: 'button', className: 'sh-btn ghost', disabled: busy, onClick: props.onClose }, '取消'),
        h(
          'button',
          { key: 'ok', type: 'button', className: 'sh-btn primary', disabled: busy, onClick: submit },
          busy ? h('span', { className: 'sh-spin' }) : null,
          busy ? ' 正在处理…' : mode === 'move' ? '移动' : '复制',
        ),
      ];

      return h(
        Modal,
        { title: '转移 / 共享 · ' + skill.name, onClose: props.onClose, footer: footer },
        h('div', { className: 'sh-hint' }, '源路径：', h('code', null, primaryPath)),
        h(
          'div',
          { className: 'sh-field' },
          h('span', null, '方式'),
          h(
            'div',
            { className: 'sh-seg' },
            h('button', { type: 'button', className: mode === 'copy' ? 'on' : '', onClick: function () { setMode('copy'); } }, '复制一份'),
            h('button', { type: 'button', className: mode === 'move' ? 'on' : '', onClick: function () { setMode('move'); } }, '移动到目标'),
          ),
        ),
        h(
          'label',
          { className: 'sh-field' },
          h('span', null, '目标目录'),
          h('select', {
            className: 'sh-select',
            value: targetRoot,
            disabled: busy,
            onChange: function (event) { setTargetRoot(event.target.value); },
          }, rootChoices(roots)),
        ),
        h(
          'label',
          { className: 'sh-field' },
          h('span', null, '目录名（可选）'),
          h('input', {
            className: 'sh-input',
            type: 'text',
            placeholder: skill.name,
            value: name,
            disabled: busy,
            maxLength: 80,
            onChange: function (event) { setName(event.target.value); },
          }),
        ),
        h(
          'label',
          { className: 'sh-check' },
          h('input', {
            type: 'checkbox',
            checked: overwrite,
            disabled: busy,
            onChange: function (event) { setOverwrite(event.target.checked); },
          }),
          h('span', null, '目标同名目录已存在时覆盖（旧目录移入回收站）'),
        ),
        error ? h('div', { className: 'sh-modal-error' }, error) : null,
        h('div', { className: 'sh-hint' }, '共享到 .agents/skills 后，其他 Agent（以及 skills.sh / npx skills）可以发现该 Skill。源 Skill 只有在选择“移动到目标”时才会从原目录移除。'),
      );
    }

    function UninstallDialog(props) {
      var skill = props.skill;
      var [confirmed, setConfirmed] = useState(false);
      var [busy, setBusy] = useState(false);
      var [error, setError] = useState('');

      var submit = async function () {
        setBusy(true);
        setError('');
        try {
          var result = await postJson(UNINSTALL_ROUTE, { path: skill.realPath });
          props.onDone(result, '已把 ' + skill.name + ' 移入回收站');
        } catch (err) {
          setError(errorText(err));
        } finally {
          setBusy(false);
        }
      };

      var footer = [
        h('button', { key: 'cancel', type: 'button', className: 'sh-btn ghost', disabled: busy, onClick: props.onClose }, '取消'),
        h(
          'button',
          { key: 'ok', type: 'button', className: 'sh-btn danger', disabled: busy || !confirmed, onClick: submit },
          busy ? h('span', { className: 'sh-spin' }) : null,
          busy ? ' 正在移除…' : '移入回收站',
        ),
      ];

      return h(
        Modal,
        { title: '卸载 · ' + skill.name, onClose: props.onClose, footer: footer },
        h('div', { className: 'sh-hint' }, '会把该 Skill 的目录移动到 ~/.dsh/skill-hub-trash，而不是直接删除；之后可以在回收站里恢复。'),
        h(
          'div',
          { className: 'sh-skill-detail', style: { borderTop: 'none', paddingTop: 0 } },
          h('div', null, h('b', null, '实体路径：'), h('code', null, skill.realPath)),
          h('div', null, h('b', null, '来源：'), skill.originLabel || skill.origin),
          h('div', null, h('b', null, '可见路径：'), String(skill.paths.length) + ' 处'),
        ),
        h(
          'label',
          { className: 'sh-check' },
          h('input', {
            type: 'checkbox',
            checked: confirmed,
            disabled: busy,
            onChange: function (event) { setConfirmed(event.target.checked); },
          }),
          h('span', null, '我了解该目录会暂时从所有 Agent 中消失，可在本插件的回收站中恢复'),
        ),
        error ? h('div', { className: 'sh-modal-error' }, error) : null,
      );
    }

    function TrashDialog(props) {
      var trash = props.trash || { entries: [], dir: '' };
      var entries = Array.isArray(trash.entries) ? trash.entries : [];
      var [busyId, setBusyId] = useState('');
      var [confirmPurge, setConfirmPurge] = useState(false);
      var [error, setError] = useState('');

      var restore = async function (entry) {
        setBusyId(entry.id);
        setError('');
        try {
          var result = await postJson(TRASH_RESTORE_ROUTE, { id: entry.id });
          props.onDone(result, '已恢复到 ' + abbreviatePath(result.restoredTo || entry.originalPath));
        } catch (err) {
          setError(errorText(err));
        } finally {
          setBusyId('');
        }
      };

      var purge = async function () {
        if (!confirmPurge) {
          setConfirmPurge(true);
          return;
        }
        setBusyId('__purge__');
        setError('');
        try {
          var result = await postJson(TRASH_EMPTY_ROUTE, { confirm: true });
          props.onDone(result, '已清空回收站（删除 ' + result.removed + ' 项）');
        } catch (err) {
          setError(errorText(err));
        } finally {
          setBusyId('');
        }
      };

      var footer = [
        h(
          'button',
          {
            key: 'purge',
            type: 'button',
            className: 'sh-btn danger',
            disabled: Boolean(busyId) || entries.length === 0,
            onClick: purge,
          },
          busyId === '__purge__' ? h('span', { className: 'sh-spin' }) : null,
          confirmPurge ? '确认永久删除全部' : '清空回收站',
        ),
        h('button', { key: 'close', type: 'button', className: 'sh-btn ghost', onClick: props.onClose }, '关闭'),
      ];

      return h(
        Modal,
        { title: '回收站', onClose: props.onClose, footer: footer },
        h('div', { className: 'sh-hint' }, '位置：', h('code', null, trash.dir || '~/.dsh/skill-hub-trash'), ' · 共 ', String(entries.length), ' 项'),
        entries.length === 0
          ? h('div', { className: 'sh-empty' }, '回收站是空的。卸载的 Skill 会先来到这里。')
          : h(
              'div',
              { className: 'sh-trash-list' },
              entries.map(function (entry) {
                return h(
                  'div',
                  { className: 'sh-trash-row', key: entry.id },
                  h(
                    'div',
                    { className: 'sh-trash-main' },
                    h('b', null, entry.name || entry.id),
                    h('code', { title: entry.originalPath }, abbreviatePath(entry.originalPath)),
                  ),
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'sh-btn tiny',
                      disabled: Boolean(busyId),
                      onClick: function () { restore(entry); },
                    },
                    busyId === entry.id ? h('span', { className: 'sh-spin' }) : null,
                    '恢复',
                  ),
                );
              }),
            ),
        error ? h('div', { className: 'sh-modal-error' }, error) : null,
      );
    }

    function SkillCard(props) {
      var skill = props.skill;

      var invokeText = null;
      if (skill.callable && skill.reasonKey === 'model-only') invokeText = '仅模型可调用';
      if (skill.callable && skill.reasonKey === 'user-only') invokeText = '仅用户可调用';

      var primaryPath = skill.paths && skill.paths[0] ? skill.paths[0].path : skill.realPath;
      var manageable = skill.origin !== 'session' && skill.paths && skill.paths.length > 0;

      var head = h(
        'div',
        { className: 'sh-skill-head' },
        h('span', { className: 'sh-dot' + (skill.callable ? ' ok' : ''), title: reasonText(skill) }),
        h('span', { className: 'sh-skill-name', title: skill.name }, skill.name),
        invokeText ? h('span', { className: 'sh-invoke' }, invokeText) : null,
      );

      var foot = h(
        'div',
        { className: 'sh-skill-foot' },
        h(
          'span',
          {
            className: 'sh-pill origin',
            title: '安装来源：' + skill.originLabel,
            style: { '--sh-src': originColor(skill.origin) },
          },
          skill.originLabel,
        ),
        h(
          'span',
          { className: 'sh-pill type', title: '类型：' + (skill.typeLabel || '其他') },
          skill.typeLabel || '其他',
        ),
      );

      var stop = function (event) {
        event.stopPropagation();
      };

      var actionBar = h(
        'div',
        { className: 'sh-actions' },
        props.shareRoot && skill.origin !== 'session'
          ? h(
              'button',
              {
                type: 'button',
                className: 'sh-btn tiny',
                title: '复制到 ' + props.shareRoot,
                onClick: function (event) { stop(event); props.onShare(skill); },
                onKeyDown: stop,
              },
              '转为共享',
            )
          : null,
        h(
          'button',
          {
            type: 'button',
            className: 'sh-btn tiny',
            title: '复制或移动到另一个 Skill 目录',
            onClick: function (event) { stop(event); props.onTransfer(skill); },
            onKeyDown: stop,
          },
          '转移',
        ),
        h('span', { className: 'sh-spacer' }),
        h(
          'button',
          {
            type: 'button',
            className: 'sh-btn tiny danger',
            title: '移动到回收站（可恢复）',
            onClick: function (event) { stop(event); props.onUninstall(skill); },
            onKeyDown: stop,
          },
          '卸载',
        ),
      );

      return h(
        'div',
        {
          className:
            'sh-skill-card ' +
            (skill.callable ? 'sh-callable' : 'sh-dead') +
            (props.inspecting ? ' sh-inspecting' : ''),
          style: { '--sh-src': originColor(skill.origin) },
          tabIndex: 0,
          'aria-label': skill.name + ' · ' + reasonText(skill),
          title: skill.name + ' · ' + reasonText(skill),
          onClick: function () {
            if (props.onToggle) props.onToggle(skill);
          },
          onKeyDown: function (event) {
            if (event.target !== event.currentTarget) return;
            if (event.key !== 'Enter' && event.key !== ' ') return;
            event.preventDefault();
            if (props.onToggle) props.onToggle(skill);
          },
        },
        head,
        h('p', { className: 'sh-skill-desc' }, skill.description || '（无 description）'),
        foot,
        h('span', { className: 'sh-skill-path', title: primaryPath }, abbreviatePath(primaryPath)),
        manageable ? actionBar : h('div', { className: 'sh-session-note' }, '会话内置 · 无本地目录'),
      );
    }

    function SkillInspector(props) {
      var skill = props.skill;
      if (!skill) {
        return h(
          'aside',
          { className: 'sh-inspector', 'aria-live': 'polite', 'aria-label': 'Skill 详情' },
          h('div', { className: 'sh-tip-title' }, '详情'),
          h('div', { className: 'sh-inspector-empty' }, '点击卡片查看状态、路径与调用权限；再次点击取消。'),
        );
      }

      var typeSourceText =
        skill.typeSource === 'frontmatter' ? 'frontmatter' : skill.typeSource === 'heuristic' ? '按名称推断' : '未分类';
      var manageable = skill.origin !== 'session' && skill.paths && skill.paths.length > 0;
      var children = [
        h('div', { className: 'sh-tip-title', key: 'title' }, skill.name),
        h('div', { key: 'status' }, h('b', null, '状态：'), reasonText(skill)),
        h(
          'div',
          { key: 'invoke' },
          h('b', null, '调用权限：'),
          'model=' + String(skill.modelInvocable) + ' · user=' + String(skill.userInvocable),
        ),
        h('div', { key: 'type' }, h('b', null, '类型：'), (skill.typeLabel || '其他') + '（' + typeSourceText + '）'),
        h('div', { key: 'source' }, h('b', null, '来源：'), skill.originLabel || skill.origin || '未知'),
      ];
      if (skill.origin !== 'session') {
        children.push(
          h('div', { key: 'catalog' }, h('b', null, 'DSH 活目录：'), skill.inCatalog ? '已匹配到条目' : '未列出（按扫描根推断）'),
        );
      }
      if (skill.description) {
        children.push(h('div', { key: 'desc' }, h('b', null, '描述：'), skill.description));
      }
      if (skill.paths && skill.paths.length > 0) {
        children.push(
          h(
            'div',
            { key: 'paths' },
            h('b', null, '可见路径（' + skill.paths.length + '）：'),
            h(
              'ul',
              { className: 'sh-detail-list' },
              skill.paths.map(function (entry, index) {
                return h(
                  'li',
                  { key: index },
                  h('code', { title: entry.path }, entry.path),
                  ' ',
                  h('span', null, '· ' + (entry.originLabel || '') + (entry.viaLink ? ' · symlink' : '')),
                );
              }),
            ),
          ),
        );
      }
      if (skill.realPath) {
        children.push(h('div', { key: 'real' }, h('b', null, '实体路径：'), h('code', null, skill.realPath)));
      }
      if (skill.linkTarget) {
        children.push(h('div', { key: 'link' }, h('b', null, 'symlink 指向：'), h('code', null, skill.linkTarget)));
      }
      if (skill.skillFile) {
        children.push(h('div', { key: 'file' }, h('b', null, 'SKILL.md：'), h('code', null, skill.skillFile)));
      }
      if (skill.readError) {
        children.push(h('div', { key: 'error' }, h('b', null, '读取警告：'), skill.readError));
      }
      if (!manageable) {
        children.push(h('div', { key: 'session', className: 'sh-hint' }, '会话内置 Skill，没有本地目录可管理。'));
      }
      return h('aside', { className: 'sh-inspector', 'aria-live': 'polite', 'aria-label': 'Skill 详情' }, children);
    }

    function SkillHubPanel() {
      useEffect(function () {
        ensureCss();
      }, []);

      var inventory = useInventory();
      var state = inventory.state;
      var data = state.data;
      var [callableOnly, setCallableOnly] = useState(false);
      var [origin, setOrigin] = useState(ALL);
      var [typeKey, setTypeKey] = useState(ALL);
      var [manageOpen, setManageOpen] = useState(false);
      var [dialog, setDialog] = useState(null);
      var [toast, setToast] = useState(null);
      var [inspectId, setInspectId] = useState('');

      var skills = data && Array.isArray(data.skills) ? data.skills : [];
      var inspected = inspectId ? skills.find(function (skill) { return skill.id === inspectId; }) || null : null;
      var writableRoots = useMemo(
        function () {
          return writableRootsOf(data);
        },
        [data],
      );
      var shareRoot = useMemo(
        function () {
          return defaultShareRoot(writableRoots);
        },
        [writableRoots],
      );
      var originTabs = useMemo(
        function () {
          return collectOriginTabs(skills);
        },
        [skills],
      );
      var typeTabs = useMemo(
        function () {
          return collectTypeTabs(data ? data.taxonomy : [], skills);
        },
        [data, skills],
      );

      var visible = useMemo(
        function () {
          return skills.filter(function (skill) {
            if (callableOnly && !skill.callable) return false;
            if (origin !== ALL && originTabKey(skill) !== origin) return false;
            if (typeKey !== ALL && (skill.typeKey || 'other') !== typeKey) return false;
            return true;
          });
        },
        [skills, callableOnly, origin, typeKey],
      );

      var sorted = useMemo(
        function () {
          return visible.slice().sort(function (a, b) {
            if (Boolean(a.callable) !== Boolean(b.callable)) return a.callable ? -1 : 1;
            return String(a.name).localeCompare(String(b.name));
          });
        },
        [visible],
      );

      useEffect(
        function () {
          if (!toast) return undefined;
          var timer = setTimeout(function () {
            setToast(null);
          }, 4200);
          return function () {
            clearTimeout(timer);
          };
        },
        [toast],
      );

      var finishMutation = useCallback(
        function (result, message) {
          setDialog(null);
          setToast({ text: message, bad: false });
          inventory.reload(false);
        },
        [inventory],
      );

      var openUrl = useCallback(async function (url) {
        try {
          var response = await fetch(OPEN_ROUTE, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ url: url }),
          });
          if (response.ok) return;
        } catch {
          /* fall through to window.open */
        }
        try {
          window.open(url, '_blank', 'noopener,noreferrer');
        } catch {
          /* nothing else to try */
        }
      }, []);

      var refreshing = state.phase === 'refreshing' || state.phase === 'loading';
      var catalogKnown = data && data.catalog ? data.catalog.available : false;

      var toolbar = h(
        'div',
        { className: 'sh-header' },
        h('h2', { className: 'sh-title' }, 'Skill Hub'),
        h('span', { className: 'sh-title-badge' }, data ? data.stats.total + ' 个 Skill' : '扫描中'),
        h('span', { className: 'sh-spacer' }),
        h(
          'button',
          {
            className: 'sh-btn',
            type: 'button',
            disabled: !data,
            onClick: function () {
              setDialog({ kind: 'install' });
            },
            title: '从本地目录或 https Git 仓库安装一个 Skill',
          },
          '＋ 安装',
        ),
        h(
          'button',
          {
            className: 'sh-btn ghost',
            type: 'button',
            disabled: !data,
            onClick: function () {
              setDialog({ kind: 'trash' });
            },
            title: '查看、恢复或清空被卸载的 Skill',
          },
          '回收站',
          data && data.trash && Array.isArray(data.trash.entries) && data.trash.entries.length > 0
            ? h('span', { className: 'sh-tab-count' }, String(data.trash.entries.length))
            : null,
        ),
        h(
          'button',
          {
            className: 'sh-btn',
            type: 'button',
            disabled: refreshing,
            onClick: function () {
              inventory.reload(true);
            },
            title: '重新扫描本机 Skill 目录',
          },
          refreshing ? h('span', { className: 'sh-spin' }) : '↻',
          ' 刷新',
        ),
        h(
          'button',
          {
            className: 'sh-btn primary',
            type: 'button',
            onClick: function () {
              openUrl(SKILLS_SH_URL);
            },
            title: '在系统浏览器中打开 skills.sh',
          },
          '获取更多 Skill',
        ),
        h(
          'button',
          {
            className: 'sh-btn ghost',
            type: 'button',
            onClick: function () {
              openUrl(MARKET_URL);
            },
            title: '在系统浏览器中打开 DSH 插件市场',
          },
          '插件市场',
        ),
      );

      var filterCard = null;
      if (data) {
        filterCard = h(
          'div',
          { className: 'sh-filter-card' },
          h(
            'button',
            {
              className: 'sh-card-summary',
              type: 'button',
              onClick: function () {
                setCallableOnly(function (prev) {
                  return !prev;
                });
              },
              title: '点击切换：仅显示当前 DSH 会话可调用的 Skill',
            },
            h('span', null, '本机扫描 '),
            h('strong', null, String(Math.max(0, skills.length - Number(data.stats.sessionOnly || 0)))),
            h('span', null, ' 个 Skill · '),
            h('span', { className: 'sh-green' }, '会话可调用 ' + data.callableCount + ' 个（含会话内置 ' + (data.stats.sessionOnly || 0) + '）'),
            catalogKnown ? null : h('span', null, '（按目录推断）'),
            h(
              'span',
              {
                role: 'button',
                tabIndex: 0,
                'aria-pressed': callableOnly,
                className: 'sh-callable-toggle' + (callableOnly ? ' on' : ''),
                onClick: function (event) {
                  event.stopPropagation();
                  setCallableOnly(function (prev) {
                    return !prev;
                  });
                },
                onKeyDown: function (event) {
                  if (event.key !== 'Enter' && event.key !== ' ') return;
                  event.preventDefault();
                  event.stopPropagation();
                  setCallableOnly(function (prev) {
                    return !prev;
                  });
                },
                title: callableOnly ? '当前只显示可调用的 Skill，再点一次显示全部' : '只看当前 DSH 会话可调用的 Skill',
              },
              callableOnly ? h('span', { className: 'sh-dot ok' }) : null,
              callableOnly ? '只看可调用 · 已开启' : '只看可调用',
            ),
          ),
          h(
            'div',
            { className: 'sh-filter-row' },
            h('span', { className: 'sh-filter-label' }, '来源'),
            h(FilterTabs, {
              ariaLabel: '按安装来源筛选',
              tabs: originTabs,
              selected: origin,
              total: skills.length,
              onSelect: setOrigin,
            }),
            h(
              'button',
              {
                type: 'button',
                className: 'sh-btn ghost tiny',
                onClick: function () {
                  setManageOpen(function (prev) {
                    return !prev;
                  });
                },
                title: '添加或移除额外的来源目录',
              },
              manageOpen ? '收起来源' : '管理来源',
            ),
          ),
          h(
            'div',
            { className: 'sh-filter-row' },
            h('span', { className: 'sh-filter-label' }, '类型'),
            h(FilterTabs, {
              ariaLabel: '按 Skill 类型筛选',
              tabs: typeTabs,
              selected: typeKey,
              total: skills.length,
              onSelect: setTypeKey,
            }),
          ),
          manageOpen
            ? h(SourceManager, {
                sources: data.customSources || [],
                onChanged: function () {
                  return inventory.reload(false);
                },
              })
            : null,
        );
      }

      var body;
      if (state.phase === 'loading' && !data) {
        body = h('div', { className: 'sh-empty' }, '正在扫描本机 Skill 目录…');
      } else if (state.phase === 'error' && !data) {
        body = h(
          'div',
          { className: 'sh-error' },
          h('div', null, '无法读取 Skill 清单：' + state.error),
          h('div', { style: { marginTop: '10px' } }, '宿主侧可能尚未就绪。确认 dsh-skill-hub 已安装并重启过 DSH。'),
          h(
            'button',
            {
              className: 'sh-btn',
              type: 'button',
              style: { marginTop: '10px' },
              onClick: function () {
                inventory.reload(false);
              },
            },
            '重试',
          ),
        );
      } else if (sorted.length === 0) {
        body = h(
          'div',
          { className: 'sh-empty' },
          h('div', null, skills.length === 0 ? '没有找到 Skill。' : '当前筛选条件下没有 Skill。'),
          h('div', null, '已扫描以下目录：'),
          h(
            'ul',
            { className: 'sh-roots' },
            (data && data.roots ? data.roots : []).map(function (root, index) {
              return h(
                'li',
                { key: index },
                h('code', null, root.root),
                root.exists ? ' · ' + root.skillCount + ' 个' : ' · 目录不存在',
              );
            }),
          ),
        );
      } else {
        body = h(
          'div',
          { className: 'sh-layout' },
          h(
            'div',
            { className: 'sh-list' },
            h(
              'div',
              { className: 'sh-grid' },
              sorted.map(function (skill) {
                return h(SkillCard, {
                  key: skill.id,
                  skill: skill,
                  inspecting: Boolean(inspected && inspected.id === skill.id),
                  onToggle: function (target) {
                    setInspectId(function (current) {
                      return current === target.id ? '' : target.id;
                    });
                  },
                  shareRoot: shareRoot,
                  onShare: function (target) {
                    setDialog({ kind: 'transfer', skill: target, defaultTarget: shareRoot });
                  },
                  onTransfer: function (target) {
                    setDialog({ kind: 'transfer', skill: target, defaultTarget: '' });
                  },
                  onUninstall: function (target) {
                    setDialog({ kind: 'uninstall', skill: target });
                  },
                });
              }),
            ),
          ),
          h(SkillInspector, { skill: inspected }),
        );
      }

      var meta = null;
      if (data) {
        var scannedAt = '';
        try {
          scannedAt = new Date(data.scannedAt).toLocaleTimeString();
        } catch {
          scannedAt = String(data.scannedAt);
        }
        meta = h(
          'div',
          { className: 'sh-meta' },
          h('span', null, '上次扫描 ' + scannedAt + ' · 用时 ' + data.durationMs + 'ms'),
          h('span', null, '项目根：' + (data.projectDirs || []).length + ' 个'),
          h('span', null, '扫描根：' + (data.roots || []).length + ' 个'),
          h('span', null, 'DSH 活目录：' + (catalogKnown ? data.catalog.skillCount + ' 条' : '不可用')),
          data.warnings && data.warnings.length > 0 ? h('span', { title: data.warnings.join('\n') }, '警告 ' + data.warnings.length + ' 条') : null,
        );
      }

      var overlay = null;
      if (data && dialog) {
        if (dialog.kind === 'install') {
          overlay = h(InstallDialog, {
            roots: writableRoots,
            onClose: function () {
              setDialog(null);
            },
            onDone: finishMutation,
          });
        } else if (dialog.kind === 'trash') {
          overlay = h(TrashDialog, {
            trash: data.trash,
            onClose: function () {
              setDialog(null);
            },
            onDone: finishMutation,
          });
        } else if (dialog.kind === 'transfer' && dialog.skill) {
          overlay = h(TransferDialog, {
            skill: dialog.skill,
            roots: writableRoots,
            defaultTarget: dialog.defaultTarget || '',
            onClose: function () {
              setDialog(null);
            },
            onDone: finishMutation,
          });
        } else if (dialog.kind === 'uninstall' && dialog.skill) {
          overlay = h(UninstallDialog, {
            skill: dialog.skill,
            onClose: function () {
              setDialog(null);
            },
            onDone: finishMutation,
          });
        }
      }

      return h(
        'div',
        { className: 'sh-root' },
        toolbar,
        filterCard,
        h('div', { className: 'sh-body' }, body),
        meta,
        overlay,
        toast ? h('div', { className: 'sh-toast' + (toast.bad ? ' bad' : '') }, toast.text) : null,
      );
    }

    function PanelIcon(props) {
      var size = props && typeof props.size === 'number' ? props.size : 18;
      var active = Boolean(props && props.active);
      return h(
        'svg',
        {
          width: size,
          height: size,
          viewBox: '0 0 24 24',
          fill: 'none',
          stroke: 'currentColor',
          strokeWidth: 1.6,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
          style: { display: 'block', opacity: active ? 1 : 0.72 },
          'aria-hidden': 'true',
        },
        h('rect', { x: 3.5, y: 3.5, width: 11, height: 11, rx: 2.2 }),
        h('rect', { x: 9.5, y: 9.5, width: 11, height: 11, rx: 2.2, opacity: 0.55 }),
        h('path', { d: 'M6 6.8h6M6 9.6h4', opacity: 0.5 }),
      );
    }

    exports.inject = ['slots'];
    exports.apply = function apply(ctx) {
      ensureCss();
      var slots = ctx && typeof ctx.get === 'function' ? ctx.get('slots') : undefined;
      if (!slots) return;

      slots.inject('sidebar.panellist', function () {
        return slots.register(
          {
            name: 'sidebar.panellist',
            id: PANEL_ID,
            order: 15,
            label: function () {
              return 'Skill Hub';
            },
          },
          PanelIcon,
        );
      });

      slots.inject('main', function () {
        return slots.register({ name: 'main', key: PANEL_ID }, SkillHubPanel);
      });
    };

    return module.exports;
  },
});
