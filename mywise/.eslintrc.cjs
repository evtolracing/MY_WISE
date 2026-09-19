module.exports = {
  root: true,
  env: {
    browser: true,
    es2020: true,
    node: true,
  },
  extends: [
    'eslint:recommended',
    'plugin:react/recommended',
    'plugin:react/jsx-runtime',
    'plugin:react-hooks/recommended',
  ],
  ignorePatterns: ['dist', '.eslintrc.cjs'],
  parserOptions: {
    ecmaVersion: 'latest',
    sourceType: 'module',
  },
  plugins: ['react-refresh'],
  settings: {
    react: {
      version: 'detect',
    },
  },
  rules: {
    'react-refresh/only-export-components': [
      'warn',
      { allowConstantExport: true },
    ],
    'react/prop-types': 'off',
    'no-unused-vars': ['warn', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
    'no-console': ['warn', { allow: ['warn', 'error'] }],
    // `while (true) { ... if (done) break }` is the normal shape of a stream
    // reader loop, not an accidental infinite loop.
    'no-constant-condition': ['error', { checkLoops: false }],
  },
  overrides: [
    {
      files: ['src/components/three/**/*.jsx'],
      rules: {
        // react-three-fiber elements take renderer props (args, position,
        // rotation, intensity, transparent, wireframe, ...) this rule does
        // not know about and would otherwise flag as invalid DOM attributes.
        'react/no-unknown-property': 'off',
      },
    },
  ],
}
