'use strict';

function stripMarkdown(markdown) {
  return String(markdown || '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/!\[([^\]]*)\]\([^)]+\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^>\s?/gm, '')
    .replace(/^\s*[-*+]\s+(\[[ xX]\]\s+)?/gm, '')
    .replace(/^\s*\d+\.\s+/gm, '')
    .replace(/^(-{3,}|\*{3,}|_{3,})$/gm, ' ')
    .replace(/\|/g, ' ')
    .replace(/[*_~]+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function computeStats(markdown) {
  const plain = stripMarkdown(markdown);
  const words = plain ? plain.split(/\s+/).filter(Boolean).length : 0;
  const chars = String(markdown || '').length;
  const readingMinutes = Math.max(1, Math.ceil(words / 210));
  const excerpt = plain.slice(0, 260);
  return { words, chars, readingMinutes, excerpt };
}

function extractHeadings(markdown) {
  const lines = String(markdown || '').replace(/\r\n?/g, '\n').split('\n');
  const headings = [];
  let inCode = false;

  for (const line of lines) {
    const trimmed = line.trim();
    if (/^```/.test(trimmed)) {
      inCode = !inCode;
      continue;
    }
    if (inCode) continue;

    const match = trimmed.match(/^(#{1,4})\s+(.+)$/);
    if (match) {
      const text = stripMarkdown(match[2]);
      const id = text
        .toLowerCase()
        .replace(/[^a-z0-9\s-]/g, '')
        .trim()
        .replace(/\s+/g, '-');
      headings.push({
        level: match[1].length,
        text,
        id: id || `section-${headings.length + 1}`,
      });
    }
  }
  return headings;
}

module.exports = {
  stripMarkdown,
  computeStats,
  extractHeadings,
};
