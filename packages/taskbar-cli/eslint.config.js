import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import globals from 'globals';
import vue from 'eslint-plugin-vue';

export default tseslint.config(
  { ignores: ['dist/**', 'node_modules/**', 'coverage/**'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  ...vue.configs['flat/essential'],
  {
    files: [
      'src/**/*.ts',
      'scripts/**/*.mjs',
      'tests/**/*.mjs',
      '*.js',
      'web/vite.config.ts',
    ],
    languageOptions: { globals: globals.node },
  },
  {
    files: ['web/**/*.ts', 'web/**/*.vue'],
    ignores: ['web/vite.config.ts'],
    languageOptions: { globals: globals.browser },
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['**/src/*', '**/src/**', 'node:*'],
              message:
                '页面仅使用 web/api 的生成契约与请求入口，不导入 Node.js 或后端源码。',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['**/*.vue'],
    languageOptions: { parserOptions: { parser: tseslint.parser } },
    rules: {
      'vue/multi-word-component-names': 'off',
    },
  },
);
