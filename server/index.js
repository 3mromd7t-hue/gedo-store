/** Entry point used by `npm start` and the container. */
import { startServer } from './node.js';

startServer().catch((error) => {
  console.error('[gedo] failed to start:', error);
  process.exit(1);
});
