/**
 * Best-effort skill taxonomy for Skill Hub.
 *
 * Frontmatter is authoritative when it names a known category/type/tag; when it
 * is missing or unknown, keywords in the name and description decide. There is
 * deliberately no ML or network call: the same record always classifies the
 * same way on every machine.
 */

export const TAXONOMY = [
  {
    key: 'dev',
    label: '编程开发',
    tone: '#6366f1',
    keywords: [
      'code', 'coding', 'program', 'programming', 'developer', 'git', 'github',
      'refactor', 'debug', 'api', 'sdk', 'compiler', 'typescript', 'javascript',
      'python', 'nodejs', 'rust', 'golang', 'java', 'shell', 'cli',
      '编程', '开发', '代码', '重构', '调试', '接口', '工程',
    ],
  },
  {
    key: 'docs',
    label: '文档处理',
    tone: '#0ea5e9',
    keywords: [
      'docx', 'word', 'document', 'docs', 'markdown', 'pdf', 'writing', 'write',
      'report', 'readme', 'manual', 'translation', 'translate',
      '文档', '写作', '排版', '报告', '说明书', '翻译', '文字',
    ],
  },
  {
    key: 'data',
    label: '表格数据',
    tone: '#10b981',
    keywords: [
      'xlsx', 'excel', 'csv', 'sql', 'database', 'spreadsheet', 'data', 'pandas',
      'analysis', 'analytics', 'chart', 'statistics', 'etl',
      '表格', '数据', '统计', '分析', '图表', '数据库',
    ],
  },
  {
    key: 'slides',
    label: '演示文稿',
    tone: '#f59e0b',
    keywords: [
      'pptx', 'ppt', 'slide', 'slides', 'deck', 'presentation', 'keynote',
      '演示', '幻灯片', '汇报', '讲稿',
    ],
  },
  {
    key: 'network',
    label: '网络运维',
    tone: '#f43f5e',
    keywords: [
      'network', 'switch', 'router', 'cisco', 'huawei', 'ruijie', 'firewall',
      'vpn', 'dns', 'tcp', 'bgp', 'ospf', 'ops', 'devops', 'deploy', 'server',
      '网络', '交换机', '路由', '防火墙', '运维', '排障', '部署',
    ],
  },
  {
    key: 'browser',
    label: '浏览器自动化',
    tone: '#8b5cf6',
    keywords: [
      'browser', 'playwright', 'selenium', 'puppeteer', 'scrape', 'scraping',
      'crawl', 'crawler', 'chrome', 'web automation',
      '浏览器', '爬虫', '抓取', '网页',
    ],
  },
  {
    key: 'test',
    label: '测试质量',
    tone: '#14b8a6',
    keywords: [
      'test', 'testing', 'qa', 'lint', 'verification', 'verify', 'review',
      'quality', 'assert',
      '测试', '质量', '校验', '验证', '审查',
    ],
  },
  {
    key: 'design',
    label: '设计前端',
    tone: '#ec4899',
    keywords: [
      'ui', 'ux', 'design', 'css', 'tailwind', 'react', 'vue', 'svelte',
      'layout', 'figma', 'frontend', 'theme',
      '设计', '界面', '前端', '样式', '配色',
    ],
  },
  {
    key: 'memory',
    label: '记忆知识',
    tone: '#0891b2',
    keywords: [
      'memory', 'recall', 'knowledge', 'note', 'notes', 'memsearch', 'context',
      'wiki', 'rag',
      '记忆', '知识', '笔记', '检索', '上下文',
    ],
  },
  {
    key: 'office',
    label: '办公协作',
    tone: '#f97316',
    keywords: [
      'office', 'email', 'calendar', 'meeting', 'slack', 'notion', 'jira',
      'collaboration', 'workspace', 'schedule',
      '办公', '协同', '邮件', '日程', '会议', '协作',
    ],
  },
  {
    key: 'other',
    label: '其他',
    tone: '#94a3b8',
    keywords: [],
  },
];

const BY_KEY = new Map(TAXONOMY.map((entry) => [entry.key, entry]));

export function taxonomyLabel(key) {
  const entry = BY_KEY.get(key);
  return entry ? entry.label : '其他';
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * ASCII keywords must match whole tokens (`ui` must not hit `build`), Chinese
 * keywords are matched as substrings.
 */
function hasKeyword(haystack, keyword) {
  if (!haystack) return false;
  const lower = keyword.toLowerCase();
  if (!/^[a-z0-9][a-z0-9 .+#-]*$/i.test(keyword)) return haystack.includes(lower);
  const pattern = new RegExp('(^|[^a-z0-9])' + escapeRegExp(lower) + '([^a-z0-9]|$)', 'i');
  return pattern.test(haystack);
}

function fieldScore(text, entry) {
  let score = 0;
  for (const keyword of entry.keywords) {
    if (hasKeyword(text, keyword)) score += 1;
  }
  return score;
}

/**
 * @param {{ name?: string, description?: string, category?: string, type?: string, tags?: string[] }} skill
 * @returns {{ typeKey: string, typeLabel: string, typeSource: 'frontmatter'|'heuristic'|'fallback' }}
 */
export function classifySkill(skill = {}) {
  const name = String(skill.name || '').toLowerCase();
  const description = String(skill.description || '').toLowerCase();
  const tags = (Array.isArray(skill.tags) ? skill.tags : []).filter(Boolean).join(' ').toLowerCase();
  const explicit = [skill.category, skill.type, tags].filter(Boolean).join(' ').toLowerCase();

  if (!explicit && !name && !description) {
    return { typeKey: 'other', typeLabel: '其他', typeSource: 'fallback' };
  }

  let best = null;
  let bestScore = 0;
  let bestFromExplicit = false;

  for (const entry of TAXONOMY) {
    if (entry.key === 'other') continue;
    const explicitScore = fieldScore(explicit, entry);
    const nameScore = fieldScore(name, entry);
    const descriptionScore = fieldScore(description, entry);
    const score = explicitScore * 6 + nameScore * 3 + descriptionScore * 1;
    if (score > bestScore) {
      bestScore = score;
      best = entry;
      bestFromExplicit = explicitScore > 0;
    }
  }

  if (!best || bestScore <= 0) {
    return { typeKey: 'other', typeLabel: '其他', typeSource: 'fallback' };
  }

  return {
    typeKey: best.key,
    typeLabel: best.label,
    typeSource: bestFromExplicit ? 'frontmatter' : 'heuristic',
  };
}
