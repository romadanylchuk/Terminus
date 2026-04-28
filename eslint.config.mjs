import { fixupPluginRules } from '@eslint/compat'
import js from '@eslint/js'
import { fileURLToPath } from 'node:url'
import importPlugin from 'eslint-plugin-import'
import reactHooks from 'eslint-plugin-react-hooks'
import tseslint from 'typescript-eslint'

const __dirname = fileURLToPath(new URL('.', import.meta.url))

export default tseslint.config(
  // Global ignores
  {
    ignores: ['out/**', 'dist/**', 'node_modules/**', '.husky/**'],
  },

  // Base: all TypeScript files
  {
    files: ['**/*.{ts,tsx}'],
    extends: [js.configs.recommended, ...tseslint.configs.recommendedTypeChecked],
    plugins: {
      import: fixupPluginRules(importPlugin),
    },
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: __dirname,
      },
    },
    rules: {
      'import/order': [
        'error',
        {
          groups: ['builtin', 'external', 'internal', 'parent', 'sibling', 'index'],
          pathGroups: [{ pattern: '@shared/**', group: 'internal' }],
          pathGroupsExcludedImportTypes: [],
          'newlines-between': 'always',
        },
      ],
      '@typescript-eslint/no-unused-vars': [
        'error',
        {
          args: 'all',
          argsIgnorePattern: '^_',
          caughtErrors: 'all',
          caughtErrorsIgnorePattern: '^_',
          destructuredArrayIgnorePattern: '^_',
          varsIgnorePattern: '^_',
          ignoreRestSiblings: true,
        },
      ],
    },
  },

  // Main + preload: no renderer imports
  {
    files: ['src/main/**/*.ts', 'src/preload/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            { group: ['**/renderer/**'], message: 'Main/preload cannot import renderer code' },
          ],
        },
      ],
    },
  },

  // Renderer: no main or preload imports; react-hooks rules
  {
    files: ['src/renderer/**/*.{ts,tsx}'],
    plugins: {
      'react-hooks': fixupPluginRules(reactHooks),
    },
    rules: {
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'warn',
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            { group: ['**/main/**'], message: 'Renderer cannot import main process code' },
            { group: ['**/preload/**'], message: 'Renderer cannot import preload; use window.terminus' },
          ],
        },
      ],
    },
  },
)
