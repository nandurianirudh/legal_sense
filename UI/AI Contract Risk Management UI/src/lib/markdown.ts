/**
 * Turn a Markdown contract into plain numbered text before it is sent.
 *
 * The server splits on numbered headings ("4. RENT"), so Markdown headings
 * ("## Rent") become numbered headings when the document has no numbers of
 * its own. Formatting marks and links are removed, so the clause offsets the
 * server returns line up with the text the browser keeps.
 */
export function markdownToText(md: string): string {
  let text = md.replace(/\r\n/g, '\n');
  // Drop front matter, HTML comments and fenced code markers.
  text = text.replace(/^---\n[\s\S]*?\n---\n/, '').replace(/<!--[\s\S]*?-->/g, '').replace(/^```.*$/gm, '');
  const lines = text.split('\n');
  const headingRe = /^(#{1,6})\s+(.*?)\s*#*\s*$/;
  const numbered = /^\s*(\d+(\.\d+)*|[A-Z]|[IVXLC]+)[.)]\s+\S/;
  const headings = lines.filter(l => headingRe.test(l));
  const alreadyNumbered = headings.length > 0 && headings.filter(h => numbered.test(h.replace(headingRe, '$2'))).length >= headings.length / 2;
  // The shallowest heading level that repeats is the clause level; a single top heading is the title.
  const levels = headings.map(h => h.match(headingRe)![1].length);
  const counts = new Map<number, number>();
  levels.forEach(l => counts.set(l, (counts.get(l) || 0) + 1));
  const clauseLevel = [...counts.entries()].filter(([, n]) => n > 1).map(([l]) => l).sort((a, b) => a - b)[0] ?? levels[0];
  let n = 0;
  const out = lines.map(line => {
    const m = line.match(headingRe);
    if (m) {
      const title = inline(m[2]);
      if (!alreadyNumbered && m[1].length === clauseLevel) return `${++n}. ${title}`;
      return title;
    }
    return inline(line
      .replace(/^\s*>\s?/, '')
      .replace(/^\s*[-*+]\s+/, '- ')
      .replace(/^\s*(\*\s*){3,}$|^\s*(-\s*){3,}$|^\s*(_\s*){3,}$/, ''));
  });
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

function inline(s: string): string {
  return s
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')        // images
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')         // links
    .replace(/`([^`]+)`/g, '$1')                     // code
    .replace(/(\*\*|__)(.+?)\1/g, '$2')              // bold
    .replace(/(^|[^\w*])(\*|_)([^*_\n]+?)\2(?!\w)/g, '$1$3')  // italic
    .replace(/~~(.+?)~~/g, '$1')
    .replace(/\\([\\`*_{}[\]()#+\-.!])/g, '$1');
}
