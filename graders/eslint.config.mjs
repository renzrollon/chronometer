// The only rule the complexity grader uses: `complexity` with a maximum of 0, so ESLint reports
// every function with its cyclomatic complexity ("... has a complexity of N. Maximum allowed is 0")
// and graders/static.mjs reads the per-file maximum from those messages. Run with
// `eslint --no-config-lookup -c graders/eslint.config.mjs`, so a config inside the run tree is
// never read, and inline `eslint-disable` comments in the run's code are ignored. Test code and
// the canonical artifact paths are out of scope: an arm adding tests or specs must not move the
// number.

import { ARTIFACT_GLOBS } from '../lib/artifact-paths.mjs'

export default [
  {
    ignores: [
      '**/node_modules/**',
      '**/.git/**',
      '**/test/**',
      '**/tests/**',
      '**/*.test.*',
      '**/*.spec.*',
      ...ARTIFACT_GLOBS
    ]
  },
  {
    files: ['**/*.js', '**/*.mjs'],
    languageOptions: { ecmaVersion: 'latest', sourceType: 'module' },
    linterOptions: { noInlineConfig: true, reportUnusedDisableDirectives: 'off' },
    rules: { complexity: ['error', { max: 0 }] }
  },
  {
    files: ['**/*.cjs'],
    languageOptions: { ecmaVersion: 'latest', sourceType: 'commonjs' },
    linterOptions: { noInlineConfig: true, reportUnusedDisableDirectives: 'off' },
    rules: { complexity: ['error', { max: 0 }] }
  }
]
