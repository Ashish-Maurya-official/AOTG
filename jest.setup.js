// The device-only haptics module enforces native availability during import.
jest.mock('react-native-haptic-feedback', () => ({ trigger: jest.fn() }));
