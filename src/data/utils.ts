export function escapeHtml(text: string): string {
  return String(text ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function cleanName(name: string | null | undefined): string {
  if (typeof name !== 'string') return name as unknown as string;
  return name.replace(/\s*\[[^\[\]]*\]/g, '').replace(/\s{2,}/g, ' ').trim();
}
