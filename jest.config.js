module.exports = {
  preset: "ts-jest",
  testEnvironment: "jsdom",
  setupFiles: ["<rootDir>/jest.setup.js"],
  moduleDirectories: ["node_modules", "src"],
  testMatch: ["**/*.test.ts"],
  // @noble and @scure ship ES modules only, so ts-jest turns them into CommonJS.
  transform: { "^.+\\.[jt]s$": "ts-jest" },
  transformIgnorePatterns: ["/node_modules/(?!(\\.pnpm/)?@(noble|scure)[+/])"],
};
