module.exports = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  // plist ships only ES modules, which jest can't require untransformed
  transform: {
    '^.+\\.tsx?$': 'ts-jest',
    '/node_modules/plist/.+\\.js$': ['ts-jest', { tsconfig: { allowJs: true, module: 'CommonJS' }, diagnostics: false }],
  },
  transformIgnorePatterns: ['/node_modules/(?!plist/)'],
  testPathIgnorePatterns: ['node_modules', 'build', 'dist'],
  moduleNameMapper: {
    '^@common/(.*)$': '<rootDir>/../../../common/src/$1',
  },
  globalSetup: '<rootDir>/jest.globalSetup.js',
  globalTeardown: '<rootDir>/jest.globalTeardown.js',
  setupFiles: ['<rootDir>/jest.setup.js'],
}
