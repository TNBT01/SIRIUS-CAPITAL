export const modelPath = /^\/models\/(manifest\.json|(?:base_lm|base_s2|tokbase_enc|tokbase_dec)\.onnx)$/;
export function blockedPath(path) {
  try { path = decodeURIComponent(path).replaceAll('\\', '/'); }
  catch { return true; }
  const parts = path.toLowerCase().split('/');
  return parts.some((p, i) =>
    (p.startsWith('.') && p !== '.vite') ||
    ['private', 'server', 'tests'].includes(p) ||
    (p === 'data' && !['src', 'sirius'].includes(parts[i - 1]))
  ) || /\.(?:pem|zip|cmd|txt|log)$/i.test(path);
}
