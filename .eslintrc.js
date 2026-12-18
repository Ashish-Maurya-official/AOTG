module.exports = {
  root: true,
  extends: '@react-native',
  ignorePatterns: [
    'android/app/build/',
    'android/build/',
    'ios/build/',
    'ios/Pods/',
    'backend/',
    'node_modules/',
  ],
  overrides: [
    {
      files: ['scripts/**/*.js', '*.config.js'],
      env: {
        node: true,
      },
    },
    {
      files: ['jest.setup.js', '**/__tests__/**/*', '**/*.test.ts', '**/*.test.tsx'],
      env: {
        jest: true,
        node: true,
      },
    },
  ],
};
