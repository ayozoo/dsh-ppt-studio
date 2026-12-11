export function slugifyFilename(title: string, ext: string): string {
  const base = (title || 'dsh-deck')
    .trim()
    .replace(/[^\u4e00-\u9fa5a-zA-Z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48)
  return `${base || 'dsh-deck'}.${ext}`
}

