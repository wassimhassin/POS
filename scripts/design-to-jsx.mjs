// Converts an approved design template section (sc-if / sc-for / {{bindings}} / style-active / style-focus) into a JSX
// component, so the ported screen keeps the design's exact structure and inline styles. Usage:
//   node scripts/design-to-jsx.mjs <in.html> <out.tsx> <ComponentName> <vmType> <vmImport> <classPrefix> [replacements.json]
// replacements.json: [["mock text in the template", "{{binding}}"], ...] for the design's sample data (names, places).
import fs from 'node:fs';

const [, , input, output, name, vmType, vmImport, prefix, replacements] = process.argv;
let src = fs.readFileSync(input, 'utf8');
for (const [from, to] of replacements ? JSON.parse(fs.readFileSync(replacements, 'utf8')) : []) {
  if (!src.includes(from)) throw new Error(`Replacement not found: ${from}`);
  src = src.split(from).join(to);
}

// ------------------------------------------------------------------ tokenizer
const tokens = [];
const re = /<!--[\s\S]*?-->|<\/([a-zA-Z][\w-]*)\s*>|<([a-zA-Z][\w-]*)((?:\s+[^\s=/>]+(?:="[^"]*")?)*)\s*(\/?)>|([^<]+)/g;
let m;
while ((m = re.exec(src))) {
  if (m[0].startsWith('<!--')) continue;
  if (m[1]) tokens.push({ t: 'close', name: m[1] });
  else if (m[2]) {
    const attrs = [];
    const ar = /([^\s=/>]+)(?:="([^"]*)")?/g;
    let a;
    while ((a = ar.exec(m[3]))) attrs.push([a[1], a[2] ?? null]);
    tokens.push({ t: 'open', name: m[2], attrs, self: m[4] === '/' });
  } else tokens.push({ t: 'text', v: m[5] });
}

const VOID = new Set(['input', 'br', 'img', 'hr', 'meta']);
function parse() {
  const root = { name: '#root', children: [] };
  const stack = [root];
  for (const tk of tokens) {
    const top = stack[stack.length - 1];
    if (tk.t === 'text') top.children.push({ text: tk.v });
    else if (tk.t === 'open') {
      const el = { name: tk.name, attrs: tk.attrs, children: [] };
      top.children.push(el);
      if (!tk.self && !VOID.has(tk.name)) stack.push(el);
    } else {
      const el = stack.pop();
      if (el.name !== tk.name) throw new Error(`Mismatched </${tk.name}> (open: ${el.name})`);
    }
  }
  if (stack.length !== 1) throw new Error('Unclosed elements: ' + stack.map((x) => x.name).join(' > '));
  return root;
}

// ------------------------------------------------------------------ emitter
const decode = (s) =>
  s.replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(+d)).replace(/&amp;/g, '&');
const loops = [];
let loopN = 0;
function expr(e) {
  e = e.trim();
  if (e === 'true' || e === 'false') return e;
  const head = e.split('.')[0];
  return loops.includes(head) ? `${head}${e.slice(head.length)}` : `vm.${e}`;
}
const lit = (s) => '`' + s.replace(/\\/g, '\\\\').replace(/`/g, '\\`').replace(/\$\{/g, '\\${') + '`';
function interp(value) {
  // a value made only of one binding is passed as is; mixed values become template literals
  const only = /^\{\{([^}]+)\}\}$/.exec(value);
  if (only) return expr(only[1]);
  const parts = value.split(/\{\{([^}]+)\}\}/);
  let out = '';
  parts.forEach((p, i) => (out += i % 2 ? '${' + expr(p) + '}' : p.replace(/\\/g, '\\\\').replace(/`/g, '\\`')));
  return '`' + out + '`';
}

const pseudo = new Map(); // css → class
function pseudoClass(kind, css) {
  const key = kind + '|' + css;
  if (!pseudo.has(key)) pseudo.set(key, `${prefix}-${kind[0]}${pseudo.size}`);
  return pseudo.get(key);
}

const ATTR = { class: 'className', for: 'htmlFor', tabindex: 'tabIndex', maxlength: 'maxLength', readonly: 'readOnly', autocomplete: 'autoComplete', spellcheck: 'spellCheck', inputmode: 'inputMode', enterkeyhint: 'enterKeyHint', viewbox: 'viewBox' };
const NUMERIC = new Set(['tabIndex', 'maxLength', 'colSpan', 'rowSpan', 'rows', 'cols']);
const camel = (s) => s.replace(/-([a-z])/g, (_, c) => c.toUpperCase());

function emitAttrs(el) {
  const out = [];
  const classes = [];
  for (const [k, v] of el.attrs) {
    if (k.startsWith('hint-')) continue;
    if (k === 'style-active' || k === 'style-focus' || k === 'style-hover') {
      classes.push(pseudoClass(k.slice(6), v));
      continue;
    }
    if (k === 'style') {
      out.push(`style={css(${v.includes('{{') ? interp(v) : lit(v)})}`);
      continue;
    }
    const jsxName = ATTR[k] ?? (k.startsWith('aria-') || k.startsWith('data-') || /^on[A-Z]/.test(k) ? k : camel(k));
    if (v === null) out.push(jsxName);
    else if (v.includes('{{')) out.push(`${jsxName}={${interp(v)}}`);
    else if (NUMERIC.has(jsxName) && /^-?\d+$/.test(v)) out.push(`${jsxName}={${v}}`);
    else out.push(`${jsxName}=${JSON.stringify(decode(v))}`);
  }
  if (classes.length) out.push(`className=${JSON.stringify(classes.join(' '))}`);
  return out.join(' ');
}

function emitText(raw, ind) {
  if (!raw.trim() && /\n/.test(raw)) return '';
  const text = decode(raw.replace(/\s*\n\s*/g, ' '));
  const parts = text.split(/\{\{([^}]+)\}\}/);
  return parts
    .map((p, i) => (i % 2 ? `{${expr(p)}}` : p ? `{${JSON.stringify(p)}}` : ''))
    .filter(Boolean)
    .map((x) => ind + x + '\n')
    .join('');
}

function emit(node, ind) {
  if ('text' in node) return emitText(node.text, ind);
  const kids = (n, i) => n.children.map((c) => emit(c, i)).join('');
  if (node.name === 'sc-if') {
    const cond = expr(/\{\{([^}]+)\}\}/.exec(node.attrs.find(([k]) => k === 'value')[1])[1]);
    return `${ind}{${cond} && (\n${ind}  <>\n${kids(node, ind + '    ')}${ind}  </>\n${ind})}\n`;
  }
  if (node.name === 'sc-for') {
    const list = expr(/\{\{([^}]+)\}\}/.exec(node.attrs.find(([k]) => k === 'list')[1])[1]);
    const as = node.attrs.find(([k]) => k === 'as')[1];
    const idx = `i${loopN++}`;
    loops.push(as);
    const body = kids(node, ind + '    ');
    loops.pop();
    return `${ind}{${list}.map((${as}, ${idx}) => (\n${ind}  <Fragment key={${idx}}>\n${body}${ind}  </Fragment>\n${ind}))}\n`;
  }
  const attrs = emitAttrs(node);
  const open = `<${node.name}${attrs ? ' ' + attrs : ''}`;
  if (!node.children.length || VOID.has(node.name)) return `${ind}${open} />\n`;
  return `${ind}${open}>\n${kids(node, ind + '  ')}${ind}</${node.name}>\n`;
}

const root = parse();
const body = root.children.map((c) => emit(c, '    ')).join('').trimEnd();
const cssRules = [...pseudo.entries()]
  .map(([key, cls]) => {
    const [kind, css] = key.split('|');
    const decl = css.split(';').filter(Boolean).map((d) => d.trim() + ' !important').join('; ');
    return `.${cls}:${kind === 'active' ? 'active' : kind === 'focus' ? 'focus' : 'hover'} { ${decl}; }`;
  })
  .join('\n');

const out = `// GENERATED from the approved design export by scripts/design-to-jsx.mjs: do not edit by hand.
// Structure, inline styles and pseudo-states are the design's own; behaviour lives in the view model.
import { Fragment } from 'react';
import { css } from '../lib/css';
import type { ${vmType} } from '${vmImport}';

export const ${name}Css = ${lit(cssRules)};

export function ${name}({ vm }: { vm: ${vmType} }) {
  return (
${body}
  );
}
`;
fs.writeFileSync(output, out);
console.log(`ok · ${pseudo.size} pseudo-state classes`);
