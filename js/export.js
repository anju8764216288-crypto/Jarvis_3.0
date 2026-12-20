/**
 * J.A.R.V.I.S. 3.0 — Client-side Markdown (.md) Blob exporter.
 * Exports chats, study courses, Knowledge Vault summaries, or notes locally.
 */
import { formatBytes, formatDateTime } from './config.js';

function slugify(str) {
  return (
    String(str || 'jarvis-export')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 48) || 'jarvis-export'
  );
}

export function downloadMarkdown(filename, content) {
  const safeName = filename.endsWith('.md') ? filename : `${filename}.md`;
  const blob = new Blob([content], { type: 'text/markdown;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = safeName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export function exportSessionMarkdown(session) {
  const lines = [
    `# ${session.title || 'J.A.R.V.I.S. Session'}`,
    '',
    `> Exported from J.A.R.V.I.S. 3.0 · ${formatDateTime(new Date())}`,
    '',
    '---',
    '',
  ];

  for (const m of session.messages || []) {
    const who = m.role === 'user' ? 'You' : `J.A.R.V.I.S.${m.tierLabel ? ` (${m.tierLabel})` : ''}`;
    lines.push(`## ${who}`);
    lines.push(`*${formatDateTime(m.createdAt)}${m.model ? ` · ${m.model}` : ''}*`);
    lines.push('');
    lines.push(m.content || '');
    if (Array.isArray(m.citations) && m.citations.length > 0) {
      lines.push('');
      lines.push('**Sources:**');
      for (const c of m.citations) {
        const loc = c.pageNumber ? `${c.sourceLabel} · p. ${c.pageNumber}` : c.sourceLabel;
        lines.push(`- [${c.index}] ${loc}`);
      }
    }
    lines.push('');
  }

  downloadMarkdown(`jarvis-chat-${slugify(session.title)}.md`, lines.join('\n'));
}

export function exportCourseMarkdown(course) {
  const completed = new Set(course.completedModules || []);
  const lines = [
    `# ${course.title}`,
    '',
    `> Level: ${course.level} · Estimated: ~${course.estimatedHours} hours · Completed: ${completed.size}/${course.modules.length}`,
    '',
    '---',
    '',
  ];
  course.modules.forEach((m, idx) => {
    const box = completed.has(idx) ? '[x]' : '[ ]';
    lines.push(`## ${box} ${m.title} (${m.hours}h)`);
    lines.push('');
    lines.push(m.summary);
    lines.push('');
    lines.push(`- **Hands-on Exercise:** ${m.exercise}`);
    lines.push('');
  });
  downloadMarkdown(`jarvis-course-${slugify(course.topic)}.md`, lines.join('\n'));
}

export function exportVaultMarkdown(docs, notes, memories) {
  const lines = [
    '# J.A.R.V.I.S. 3.0 — Knowledge Vault Summary',
    '',
    `> Exported ${formatDateTime(new Date())}`,
    '',
    '## Indexed Documents',
    '',
  ];

  const fileDocs = docs.filter((d) => d.sourceType === 'pdf' || d.sourceType === 'text');
  if (fileDocs.length === 0) {
    lines.push('_No uploaded PDFs or text files yet._');
  } else {
    for (const d of fileDocs) {
      lines.push(
        `- **${d.name}** — ${d.pageCount} page(s) · ${d.chunkCount} chunks · ${formatBytes(d.fileSizeBytes)} · status: ${d.status}`
      );
    }
  }

  lines.push('', '## Saved Notes', '');
  if (!notes.length) lines.push('_No notes saved._');
  for (const n of notes) {
    lines.push(`### ${n.title}`);
    lines.push(`*${n.tag || 'General'} · ${formatDateTime(n.updatedAt || n.createdAt)}*`);
    lines.push('');
    lines.push(n.content);
    lines.push('');
  }

  lines.push('## Memory Bank', '');
  if (!memories.length) lines.push('_No memories saved._');
  for (const mem of memories) {
    lines.push(`- **${mem.key}:** ${mem.value} *(${mem.category || 'Preference'})*`);
  }

  downloadMarkdown('jarvis-knowledge-vault.md', lines.join('\n'));
}
