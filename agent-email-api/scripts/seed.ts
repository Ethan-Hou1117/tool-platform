/**
 * Seed script for local development
 *
 * Creates a test project and API keys
 *
 * Usage: npx tsx scripts/seed.ts
 */

import { db, projects, apiKeys } from "../src/db/index.js";
import { generateId, generateApiKey } from "../src/lib/crypto.js";

async function seed() {
  console.log("Seeding database...\n");

  // Create test project
  const projectId = generateId("proj");
  await db.insert(projects).values({
    id: projectId,
    name: "Test Project",
  });
  console.log(`Created project: ${projectId}`);

  // Create agent API key
  const agentKey = generateApiKey("agent");
  await db.insert(apiKeys).values({
    id: generateId("key"),
    projectId,
    keyHash: agentKey.hash,
    keyPrefix: agentKey.prefix,
    type: "agent",
    name: "Test Agent Key",
  });
  console.log(`\nAgent API Key (save this!):`);
  console.log(`  ${agentKey.key}`);

  // Create secret API key
  const secretKey = generateApiKey("secret");
  await db.insert(apiKeys).values({
    id: generateId("key"),
    projectId,
    keyHash: secretKey.hash,
    keyPrefix: secretKey.prefix,
    type: "secret",
    name: "Test Secret Key",
  });
  console.log(`\nSecret API Key (save this!):`);
  console.log(`  ${secretKey.key}`);

  console.log(`
Done!

Test with:
  curl -H "Authorization: Bearer ${agentKey.key}" http://localhost:3000/v1/connections
`);

  process.exit(0);
}

seed().catch((err) => {
  console.error("Seed failed:", err);
  process.exit(1);
});
