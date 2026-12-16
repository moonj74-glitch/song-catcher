// Loads Playwright from the project (npm install) or, failing that, from a preinstalled copy.
try { module.exports = require('playwright'); }
catch (e) { module.exports = require('/opt/npm-tools/node_modules/playwright'); }
