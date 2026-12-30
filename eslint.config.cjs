// ESLint 扁平配置：先启用高价值正确性规则，避免一次性格式化/重写历史代码。
const globals = require('globals');

const correctnessRules = {
  'no-async-promise-executor': 'error',
  'no-compare-neg-zero': 'error',
  'no-cond-assign': ['error', 'except-parens'],
  'no-constant-condition': ['error', { checkLoops: false }],
  'no-dupe-args': 'error',
  'no-dupe-keys': 'error',
  'no-duplicate-case': 'error',
  'no-fallthrough': 'error',
  'no-func-assign': 'error',
  'no-invalid-regexp': 'error',
  'no-loss-of-precision': 'error',
  'no-obj-calls': 'error',
  'no-self-assign': 'error',
  'no-self-compare': 'error',
  'no-sparse-arrays': 'error',
  'no-unexpected-multiline': 'error',
  'no-unreachable-loop': 'error',
  'no-unsafe-finally': 'error',
  'no-unsafe-negation': 'error',
  'no-unsafe-optional-chaining': 'error',
  'use-isnan': 'error',
  'valid-typeof': 'error',
};

module.exports = [
  {
    ignores: [
      '.*/**',
      'node_modules/**',
      'vendor/**',
      'release/**',
      'build/**',
      '.build/**',
      '.poc/**',
      '.npm-cache/**',
      '.tmp-test/**',
      'electron/assets/**',
      'landing/**',
      'docs/**',
      'mockups/**',
    ],
  },
  {
    files: ['electron/**/*.cjs', 'scripts/**/*.cjs', 'tests/**/*.cjs', '*.cjs'],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'commonjs',
      globals: {
        ...globals.node,
      },
    },
    rules: {
      ...correctnessRules,
      'no-undef': 'error',
      'no-unused-vars': 'off',
      'no-empty': ['error', { allowEmptyCatch: true }],
    },
  },
  {
    files: ['**/*.mjs'],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      globals: {
        ...globals.node,
      },
    },
    rules: {
      ...correctnessRules,
      'no-undef': 'error',
      'no-unused-vars': 'off',
      'no-empty': ['error', { allowEmptyCatch: true }],
    },
  },
  {
    files: ['src/**/*.js'],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'script',
      globals: {
        ...globals.browser,
        Vue: 'readonly',
      },
    },
    rules: {
      ...correctnessRules,
      'no-unused-vars': 'off',
      'no-empty': ['error', { allowEmptyCatch: true }],
      'no-undef': 'off',
    },
  },
  {
    files: ['electron/preload/**/*.cjs', 'scripts/antd-entry.mjs'],
    languageOptions: {
      globals: {
        ...globals.browser,
      },
    },
  },
  {
    files: [
      'electron/main/db/**/*.cjs',
      'electron/main/ipc/**/*.cjs',
      'electron/main/services/clipboard-selection.cjs',
      'electron/preload/**/*.cjs',
      'src/features/capture/capture-agent-actions.js',
      'src/features/widgets/WidgetsOptions.js',
      'src/features/widgets/WidgetsHelpers.js',
      'src/features/workbench/WorkbenchOptions.js',
      'src/features/workbench/WorkbenchHelpers.js',
      'tests/capture-agent-actions.test.cjs',
      'tests/db/**/*.cjs',
      'tests/ipc/**/*.cjs',
      'tests/note-store.test.cjs',
      'tests/preload/**/*.cjs',
      'tests/translate/clipboard-selection.test.cjs',
      'tests/widgets/model.test.cjs',
      'tests/widgets/view-render.test.cjs',
      'tests/workbench/**/*.cjs',
      'scripts/check-architecture.cjs',
    ],
    rules: {
      ...correctnessRules,
      'no-unused-vars': ['error', { args: 'after-used', caughtErrors: 'none' }],
    },
  },
];
