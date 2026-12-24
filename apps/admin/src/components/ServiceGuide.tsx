import { Alert, Spin, Typography } from 'antd';
import { Fragment, type ReactNode } from 'react';
import { fill, guideVars, loadGuide, snippet, type GuideInput } from '../guides';
import { useLoad } from '../hooks';
import { currentLanguage, t } from '../i18n';

/** Texto en línea: `código`, **negrita** y [enlace](url). */
function inline(s: string): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /`([^`]+)`|\*\*([^*]+)\*\*|\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(s))) {
    if (m.index > last) out.push(s.slice(last, m.index));
    if (m[1] !== undefined) out.push(<Typography.Text key={m.index} code>{m[1]}</Typography.Text>);
    else if (m[2] !== undefined) out.push(<strong key={m.index}>{m[2]}</strong>);
    else out.push(<a key={m.index} href={m[4]} target="_blank" rel="noreferrer">{m[3]}</a>);
    last = re.lastIndex;
  }
  if (last < s.length) out.push(s.slice(last));
  return out;
}

function Code({ text }: { text: string }) {
  return (
    <div className="guide-code">
      <Typography.Text copyable={{ text, tooltips: [t("Copiar"), t("Copiado")] }} className="guide-copy" />
      <pre className="mono">{text}</pre>
    </div>
  );
}

type Block = { kind: 'h' | 'p'; text: string } | { kind: 'ul' | 'ol'; items: string[]; start?: number } | { kind: 'code'; text: string };

/** Convierte el markdown reducido de las guías en bloques; omite las secciones cuyos bloques de código no existen para el tipo. */
export function parseGuide(src: string, g: GuideInput): Block[] {
  const vars = guideVars(g);
  const sections: { blocks: Block[]; refs: number; found: number }[] = [{ blocks: [], refs: 0, found: 0 }];
  let cur = sections[0];
  const lines = src.replace(/\r/g, '').split('\n');
  let para: string[] = [];
  const flush = () => { if (para.length) { cur.blocks.push({ kind: 'p', text: fill(para.join(' '), vars) }); para = []; } };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();
    if (!trimmed) { flush(); continue; }
    if (trimmed.startsWith('### ')) {
      flush();
      cur = { blocks: [{ kind: 'h', text: fill(trimmed.slice(4), vars) }], refs: 0, found: 0 };
      sections.push(cur);
      continue;
    }
    if (trimmed.startsWith('@@')) {
      flush();
      const code = snippet(trimmed.slice(2).trim(), g.type);
      cur.refs++;
      if (code !== undefined) { cur.found++; cur.blocks.push({ kind: 'code', text: fill(code, vars) }); }
      continue;
    }
    if (trimmed.startsWith('```')) {
      flush();
      const body: string[] = [];
      for (i++; i < lines.length && !lines[i].trim().startsWith('```'); i++) body.push(lines[i]);
      cur.blocks.push({ kind: 'code', text: fill(body.join('\n'), vars) });
      continue;
    }
    const ul = /^- (.*)$/.exec(trimmed);
    const ol = /^(\d+)\. (.*)$/.exec(trimmed);
    if (ul || ol) {
      flush();
      const kind = ul ? 'ul' : 'ol';
      const prev = cur.blocks[cur.blocks.length - 1];
      const text = fill(ul ? ul[1] : ol![2], vars);
      if (prev && prev.kind === kind) prev.items.push(text);
      else cur.blocks.push({ kind, items: [text], start: ol ? Number(ol[1]) : undefined });
      continue;
    }
    // Continuación de un elemento de lista (línea con sangría).
    const prev = cur.blocks[cur.blocks.length - 1];
    if (/^\s+/.test(line) && !para.length && prev && (prev.kind === 'ul' || prev.kind === 'ol')) {
      prev.items[prev.items.length - 1] += ` ${fill(trimmed, vars)}`;
      continue;
    }
    para.push(trimmed);
  }
  flush();
  return sections.filter((s) => !s.refs || s.found).flatMap((s) => s.blocks);
}

/** Pestaña «Guía» de un servicio: cómo levantarlo en local, configurarlo y usarlo. */
export default function ServiceGuide(props: GuideInput) {
  const doc = useLoad(() => loadGuide(props.type), [props.type, currentLanguage()]);
  if (doc.loading) return <Spin />;
  if (doc.error) return <Alert type="error" showIcon title={doc.error} />;
  if (!doc.data) return <Typography.Text type="secondary">{t("Este tipo todavía no tiene guía.")}</Typography.Text>;
  const blocks = parseGuide(doc.data, props);
  return (
    <div className="guide">
      {blocks.map((b, i) => (
        <Fragment key={i}>
          {b.kind === 'h' && <Typography.Title level={5}>{inline(b.text)}</Typography.Title>}
          {b.kind === 'p' && <Typography.Paragraph>{inline(b.text)}</Typography.Paragraph>}
          {b.kind === 'ul' && <ul>{b.items.map((x, j) => <li key={j}>{inline(x)}</li>)}</ul>}
          {b.kind === 'ol' && <ol start={b.start}>{b.items.map((x, j) => <li key={j}>{inline(x)}</li>)}</ol>}
          {b.kind === 'code' && <Code text={b.text} />}
        </Fragment>
      ))}
    </div>
  );
}
