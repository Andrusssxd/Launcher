/** @type {import('eslint').Linter.Config} */
module.exports = {
  root: true,
  env: {
    browser: true,
    node: true,
    es2022: true
  },
  parser: '@typescript-eslint/parser',
  parserOptions: {
    ecmaVersion: 'latest',
    sourceType: 'module',
    ecmaFeatures: {
      jsx: true
    }
  },
  plugins: ['@typescript-eslint', 'react', 'react-hooks'],
  extends: [
    'eslint:recommended',
    'plugin:@typescript-eslint/recommended',
    'plugin:react/recommended',
    'plugin:react-hooks/recommended'
  ],
  settings: {
    react: {
      version: 'detect'
    }
  },
  rules: {
    // TypeScript
    '@typescript-eslint/no-unused-vars': ['warn', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
    '@typescript-eslint/explicit-function-return-type': 'off',
    '@typescript-eslint/no-explicit-any': 'off',

    // React
    'react/react-in-jsx-scope': 'off',
    'react/prop-types': 'off',

    // General
    'no-console': 'off',
    'prefer-const': 'error'
  },
  overrides: [
    {
      // Main and preload run in Node.js — disable browser rules
      files: ['src/main/**/*.ts', 'src/preload/**/*.ts'],
      env: {
        browser: false,
        node: true
      },
      rules: {
        'react/react-in-jsx-scope': 'off',
        'react-hooks/rules-of-hooks': 'off'
      }
    },
    {
      // Shared code runs in both contexts
      files: ['src/shared/**/*.ts'],
      env: {
        browser: false,
        node: true
      },
      rules: {
        'react/react-in-jsx-scope': 'off',
        'react-hooks/rules-of-hooks': 'off'
      }
    },
    {
      // Renderer runs in browser — disable Node.js rules
      files: ['src/renderer/**/*.{ts,tsx}'],
      env: {
        browser: true,
        node: false
      }
    }
  ],
  ignorePatterns: ['out/', 'release/', 'node_modules/', '*.config.ts', '*.config.js']
}
