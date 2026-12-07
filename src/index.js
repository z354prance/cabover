'use strict';
const { boot } = require('./boot');

const app = boot();
app.server.listen(app.config.port, app.config.host || undefined, () => {
  console.log(`Cabover (${app.config.mode}) listening on port ${app.config.port}. Data: ${app.config.dataDir}`);
});
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => app.close().then(() => process.exit(0)));
