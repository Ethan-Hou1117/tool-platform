import { beforeAll, afterAll, beforeEach } from "vitest";

// Set test environment variables before any imports
process.env.NODE_ENV = "test";
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || "postgres://postgres:postgres@localhost:5432/agentemail_test";
process.env.ENCRYPTION_KEY = "test-encryption-key-32-chars-ok!";
process.env.PORT = "0"; // Random port
process.env.HOST = "127.0.0.1";
process.env.BASE_URL = "http://localhost:3000";
process.env.GOOGLE_CLIENT_ID = "test-google-client-id";
process.env.GOOGLE_CLIENT_SECRET = "test-google-client-secret";

// Global test state
export let testServer: { url: string; close: () => Promise<void> } | null = null;

beforeAll(async () => {
  // Server setup happens in individual test files via setupTestServer()
});

afterAll(async () => {
  if (testServer) {
    await testServer.close();
    testServer = null;
  }
});

beforeEach(async () => {
  // Individual tests handle their own cleanup
});
