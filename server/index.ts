import { createApp } from "./app";
import { config } from "./config";
import { openDb } from "./db";

const db = await openDb();
const app = await createApp(db);
app.server.listen(config.port, () => console.log(`Krikbuzz Live is on http://localhost:${config.port}`));
app.recent.start();

let closing = false;
for (const signal of ["SIGTERM", "SIGINT"] as const) {
  process.on(signal, async () => {
    if (closing) return;
    closing = true;
    setTimeout(() => process.exit(1), 8000).unref();
    await app.close();
    await db.close();
    process.exit(0);
  });
}
