import { seedDatabase } from "../src/server/db/seed";
import { createApp } from "../src/server/index";

let initialized = false;
function ensureReady() {
  if (!initialized) {
    seedDatabase();
    initialized = true;
  }
}

const app = createApp();

export default function handler(
  req: Parameters<typeof app>[0],
  res: Parameters<typeof app>[1]
) {
  ensureReady();
  return app(req, res);
}
