const EXT = {
  js: 'javascript', jsx: 'javascript', mjs: 'javascript', cjs: 'javascript',
  ts: 'typescript', tsx: 'typescript', mts: 'typescript', cts: 'typescript',
  py: 'python', go: 'go', java: 'java',
  json: 'json', md: 'markdown', yml: 'yaml', yaml: 'yaml', css: 'css', scss: 'css', html: 'html',
  sql: 'sql', sh: 'shell', rb: 'ruby', rs: 'rust', php: 'php', kt: 'kotlin', swift: 'swift', c: 'c', h: 'c', cpp: 'cpp', cs: 'csharp',
};
export const SOURCE_LANGS = new Set(['javascript', 'typescript', 'python', 'go', 'java']);

export function languageOf(path) {
  const m = path.match(/\.([A-Za-z0-9]+)$/);
  return (m && EXT[m[1].toLowerCase()]) || 'other';
}
export const isSource = (path) => SOURCE_LANGS.has(languageOf(path));

export function isTestPath(path) {
  return (
    /(^|\/)(__tests__|tests?|spec|specs|e2e)\//i.test(path) ||
    /\.(test|spec)\.[cm]?[jt]sx?$/.test(path) ||
    /_test\.(go|py)$/.test(path) || /(^|\/)test_[^/]+\.py$/.test(path) ||
    /Tests?\.java$/.test(path)
  );
}

const IGNORED_DIRS = new Set([
  'node_modules', '.git', 'dist', 'build', 'out', 'vendor', 'coverage', '.next', '.nuxt', 'target',
  '__pycache__', '.venv', 'venv', '.idea', '.vscode', 'bower_components', '.gradle', '.cache', '.turbo',
]);
export function isIgnored(path) {
  const parts = path.split('/');
  if (parts.slice(0, -1).some((p) => IGNORED_DIRS.has(p))) return true;
  return /(\.min\.js|\.map|\.lock|package-lock\.json|pnpm-lock\.yaml|yarn\.lock|\.(png|jpe?g|gif|ico|svg|woff2?|ttf|eot|pdf|zip|gz|mp4|mp3|webp|bin|exe|dll|so|jar|class))$/i.test(path);
}

/** İçeriği okunması gereken dosyalar: kaynak, README, çözümleme için gereken yapılandırmalar. */
export function shouldRead(path) {
  return (
    isSource(path) ||
    /(^|\/)(tsconfig[^/]*\.json|jsconfig\.json|package\.json|go\.mod)$/.test(path) ||
    /(^|\/)readme[^/]*\.md$/i.test(path) || /^docs\/.*\.md$/i.test(path)
  );
}
