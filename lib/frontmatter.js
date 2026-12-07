/**
 * Minimal, dependency-free YAML frontmatter reader for SKILL.md files.
 *
 * It deliberately implements only the subset that appears in practice on
 * agent-skill files: top-level scalars, quoted scalars, inline arrays,
 * block lists, one level of nested maps (`metadata:`), and literal/folded
 * block scalars (`|`, `>`, with optional chomping). Anything it does not
 * understand is kept as a plain string instead of throwing, because a single
 * malformed frontmatter must never break the whole inventory.
 */

/** Strip a UTF-8 BOM without touching the rest of the text. */
export function stripBom(text) {
  return typeof text === 'string' && text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

function parseDoubleQuoted(raw) {
  const body = raw.slice(1, -1);
  try {
    return JSON.parse('"' + body.replace(/(^|[^\\])"/g, '$1\\"') + '"');
  } catch {
    return body.replace(/\\n/g, '\n').replace(/\\"/g, '"').replace(/\\\\/g, '\\');
  }
}

function parseSingleQuoted(raw) {
  return raw.slice(1, -1).replace(/''/g, "'");
}

function splitInlineArray(raw) {
  const inner = raw.slice(1, -1).trim();
  if (inner === '') return [];
  const out = [];
  let buf = '';
  let quote = null;
  for (let i = 0; i < inner.length; i += 1) {
    const ch = inner[i];
    if (quote) {
      buf += ch;
      if (ch === quote && inner[i - 1] !== '\\') quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      buf += ch;
      continue;
    }
    if (ch === ',') {
      out.push(buf.trim());
      buf = '';
      continue;
    }
    buf += ch;
  }
  if (buf.trim() !== '') out.push(buf.trim());
  return out.map(parseScalar);
}

/** Parse a single YAML scalar into string | number | boolean | null. */
export function parseScalar(raw) {
  const value = String(raw == null ? '' : raw).trim();
  if (value === '' || value === '~' || /^null$/i.test(value)) return null;
  if (/^true$/i.test(value)) return true;
  if (/^false$/i.test(value)) return false;
  if (/^-?\d+(\.\d+)?$/.test(value)) return Number(value);
  if (value.startsWith('"') && value.endsWith('"') && value.length >= 2) return parseDoubleQuoted(value);
  if (value.startsWith("'") && value.endsWith("'") && value.length >= 2) return parseSingleQuoted(value);
  if (value.startsWith('[') && value.endsWith(']')) return splitInlineArray(value);
  return value;
}

/** Quote-aware split of `key: value` — returns null when the line is not a mapping entry. */
function splitKeyValue(text) {
  let quote = null;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quote) {
      if (ch === quote && text[i - 1] !== '\\') quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (ch === ':' && (i + 1 === text.length || /\s/.test(text[i + 1]))) {
      const key = text.slice(0, i).trim().replace(/^["']|["']$/g, '');
      return { key, rest: text.slice(i + 1).trim() };
    }
  }
  return null;
}

function isBlockScalarToken(token) {
  return /^[|>][+-]?\d*$/.test(token) || /^[|>][+-]?$/.test(token);
}

function collectBlockScalar(lines, startIndex, parentIndent, token) {
  const collected = [];
  let i = startIndex;
  let blockIndent = -1;
  for (; i < lines.length; i += 1) {
    const line = lines[i];
    if (line.trim() === '') {
      collected.push('');
      continue;
    }
    const indent = line.match(/^\s*/)[0].length;
    if (indent <= parentIndent) break;
    if (blockIndent === -1) blockIndent = indent;
    collected.push(line.slice(Math.min(blockIndent, indent)));
  }
  while (collected.length > 0 && collected[collected.length - 1] === '') collected.pop();
  const folded = token.startsWith('>');
  let text = folded ? collected.join(' ').replace(/ {2,}/g, ' ') : collected.join('\n');
  if (token.endsWith('-')) text = text.replace(/\n+$/, '');
  else text += '\n';
  return { text, nextIndex: i };
}

function parseBlock(lines, startIndex, indent) {
  let i = startIndex;
  while (i < lines.length && lines[i].trim() === '') i += 1;
  if (i >= lines.length) return { value: null, nextIndex: i };
  const firstIndent = lines[i].match(/^\s*/)[0].length;
  const isList = firstIndent >= indent && /^-(?: |$)/.test(lines[i].trim());
  if (isList) {
    const items = [];
    while (i < lines.length) {
      const line = lines[i];
      if (line.trim() === '') {
        i += 1;
        continue;
      }
      const lineIndent = line.match(/^\s*/)[0].length;
      if (lineIndent < indent) break;
      const text = line.trim();
      if (!/^-(?: |$)/.test(text)) break;
      const itemText = text.slice(1).trim();
      if (itemText === '') {
        const nested = parseBlock(lines, i + 1, lineIndent + 2);
        items.push(nested.value);
        i = nested.nextIndex;
        continue;
      }
      const kv = splitKeyValue(itemText);
      if (kv && !/^["']/.test(itemText)) {
        const obj = {};
        const value = kv.rest === '' ? null : parseScalar(kv.rest);
        obj[kv.key] = value;
        i += 1;
        while (i < lines.length) {
          const cont = lines[i];
          if (cont.trim() === '') {
            i += 1;
            continue;
          }
          const contIndent = cont.match(/^\s*/)[0].length;
          if (contIndent <= lineIndent) break;
          const contKv = splitKeyValue(cont.trim());
          if (!contKv) break;
          obj[contKv.key] = contKv.rest === '' ? null : parseScalar(contKv.rest);
          i += 1;
        }
        items.push(obj);
        continue;
      }
      items.push(parseScalar(itemText));
      i += 1;
    }
    return { value: items, nextIndex: i };
  }

  const map = {};
  while (i < lines.length) {
    const line = lines[i];
    if (line.trim() === '') {
      i += 1;
      continue;
    }
    const lineIndent = line.match(/^\s*/)[0].length;
    if (lineIndent < indent) break;
    const text = line.slice(lineIndent);
    if (/^-(?: |$)/.test(text)) break;
    const kv = splitKeyValue(text);
    if (!kv) {
      i += 1;
      continue;
    }
    if (kv.rest === '') {
      const nested = parseBlock(lines, i + 1, lineIndent + 1);
      map[kv.key] = nested.value;
      i = nested.nextIndex;
      continue;
    }
    if (isBlockScalarToken(kv.rest)) {
      const block = collectBlockScalar(lines, i + 1, lineIndent, kv.rest);
      map[kv.key] = block.text;
      i = block.nextIndex;
      continue;
    }
    map[kv.key] = parseScalar(kv.rest);
    i += 1;
  }
  return { value: map, nextIndex: i };
}

/**
 * Split a SKILL.md source into frontmatter data and body.
 * @param {string} source
 * @returns {{ data: Record<string, unknown>, body: string, hasFrontmatter: boolean }}
 */
export function parseFrontmatter(source) {
  const text = stripBom(String(source || ''));
  const lines = text.split(/\r?\n/);
  if (lines.length === 0 || !/^---\s*$/.test(lines[0].trim())) {
    return { data: {}, body: text.trim(), hasFrontmatter: false };
  }
  let end = -1;
  for (let i = 1; i < lines.length; i += 1) {
    if (/^(---|\.\.\.)\s*$/.test(lines[i].trim())) {
      end = i;
      break;
    }
  }
  if (end === -1) return { data: {}, body: text.trim(), hasFrontmatter: false };
  const yamlLines = lines.slice(1, end);
  let data = {};
  try {
    const parsed = parseBlock(yamlLines, 0, 0);
    if (parsed.value && typeof parsed.value === 'object' && !Array.isArray(parsed.value)) data = parsed.value;
  } catch {
    data = {};
  }
  return { data, body: lines.slice(end + 1).join('\n').trim(), hasFrontmatter: true };
}

/** First meaningful paragraph of a skill body, used as a description fallback. */
export function firstParagraph(body, maxLength = 160) {
  const lines = String(body || '').split(/\r?\n/);
  const parts = [];
  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed === '') {
      if (parts.length > 0) break;
      continue;
    }
    if (/^#{1,6}\s/.test(trimmed)) {
      if (parts.length > 0) break;
      continue;
    }
    if (/^<[A-Z0-9_]+>$/.test(trimmed)) continue;
    parts.push(trimmed.replace(/^[-*+]\s+/, ''));
  }
  const paragraph = parts.join(' ').replace(/\s+/g, ' ').trim();
  if (paragraph.length <= maxLength) return paragraph;
  return paragraph.slice(0, maxLength - 1).trimEnd() + '…';
}
