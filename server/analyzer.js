const path = require('node:path');
const crypto = require('node:crypto');
const LANGUAGE_EXTENSIONS = {
  '.js': 'JavaScript', '.cjs': 'JavaScript', '.mjs': 'JavaScript',
  '.ts': 'TypeScript', '.tsx': 'TypeScript', '.jsx': 'JavaScript / JSX',
  '.py': 'Python', '.java': 'Java', '.go': 'Go', '.rs': 'Rust',
  '.php': 'PHP', '.rb': 'Ruby', '.cs': 'C#', '.cpp': 'C++', '.cc': 'C++', '.c': 'C'
};
function analyzeProject(files) {
  const languages = new Map();
  const paths = files.map((file) => file.path);
  const allText = files.map((file) => `${file.path}\n${file.content}`).join('\n');
  for (const file of files) {
    const extension = path.extname(file.path).toLowerCase();
    const language = LANGUAGE_EXTENSIONS[extension];
    if (language) languages.set(language, (languages.get(language) || 0) + 1);
  }
  const packageFile = files.find((file) => file.path === 'package.json');
  let packageInfo = null;
  if (packageFile) {
    try {
      const parsed = JSON.parse(packageFile.content);
      packageInfo = {
        name: parsed.name || null,
        version: parsed.version || null,
        scripts: Object.keys(parsed.scripts || {}),
        dependencies: Object.keys(parsed.dependencies || {}).length
      };
    } catch {
      packageInfo = { error: 'package.json could not be parsed' };
    }
  }
  const signals = [];
  if (/function\s+calculateSubtotal|calculateSubtotal\s*=/.test(allText)) signals.push('cart-subtotal-function');
  if (/module\.exports|export\s+(default|function|const)/.test(allText)) signals.push('module-exports');
  if (packageInfo) signals.push('package-manifest');
  if (paths.some((filePath) => /(^|\/)(test|tests|__tests__)(\/|$)/.test(filePath))) signals.push('existing-tests');
  const fingerprintInput = files
    .map((file) => `${file.path}\0${file.content}`)
    .sort()
    .join('\0');
  const fingerprint = crypto.createHash('sha256').update(fingerprintInput).digest('hex');
  // Compatibility is owned by the recipe contracts themselves. A mention in a
  // README or test file must never make an unrelated project appear compatible.
  const supportedRecipeIds = require('./recipes').getCompatibleRecipes(files).map((recipe) => recipe.id);
  return {
    fileCount: files.length,
    totalBytes: files.reduce((sum, file) => sum + Buffer.byteLength(file.content), 0),
    languages: [...languages.entries()].sort((a, b) => b[1] - a[1]).map(([name, count]) => ({ name, count })),
    packageInfo,
    signals,
    detectedEntrypoints: paths.filter((filePath) => /^(src\/)?(index|main|app)\.(js|jsx|ts|tsx|py)$/.test(filePath)),
    fingerprint,
    supportedRecipeIds
  };
}
module.exports = { analyzeProject, LANGUAGE_EXTENSIONS };
