module.exports = {
  preset: '@react-native/jest-preset',
  globalSetup: '<rootDir>/scripts/jestPrepareBrand.js',
  setupFilesAfterEnv: ['<rootDir>/jest.setup.js'],
  transformIgnorePatterns: [
    'node_modules/(?!((jest-)?react-native|react-native-linear-gradient|@react-native(-community)?|@reduxjs|react-redux|redux|redux-thunk|immer|reselect)/)',
  ],
};
