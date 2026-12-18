// The npm package that installs each tool the harness pins (design D13). One map, read by the doctor's
// fix lines, the operator guide's `npm install -g` test and the setup. `arms/interlock/setup.sh` and
// `arms/openspec/setup.sh` keep the openspec name as text in an error message: they are shell, and arm
// recipes are frozen once a phase has rows.

export const NPM_PACKAGES = Object.freeze({
  claude: '@anthropic-ai/claude-code',
  openspec: '@fission-ai/openspec',
  jscpd: 'jscpd',
  knip: 'knip',
  eslint: 'eslint',
  // the packages the eslint config loads (graders/eslint.config.mjs), pinned in graders/static-tools.json
  'eslint-plugin-sonarjs': 'eslint-plugin-sonarjs',
  '@typescript-eslint/parser': '@typescript-eslint/parser',
  typescript: 'typescript'
})
