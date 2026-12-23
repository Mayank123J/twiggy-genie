import { seedDatabase } from "./db/seed";
import { createApp } from "./index";

let initialized = false;
function ensureReady() {
  if (!initialized) {
    seedDatabase();
    initialized = true;
  }
}

const app = createApp();

function handler(
  req: Parameters<typeof app>[0],
  res: Parameters<typeof app>[1]
) {
  ensureReady();
  return app(req, res);
}

module.exports = handler;
