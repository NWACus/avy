jest.mock('react-native-background-actions', () => ({
  __esModule: true,
  default: {
    start: jest.fn(() => Promise.resolve()),
    stop: jest.fn(() => Promise.resolve()),
    isRunning: jest.fn(() => false),
    on: jest.fn(),
  },
}));
