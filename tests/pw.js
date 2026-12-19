// Loads Playwright from the project (npm install) or, failing that, from a preinstalled copy.
// SC_BROWSER_EXECUTABLE optionally selects an installed Chromium for every suite on this PC.
let pw;
try { pw = require('playwright'); }
catch (e) { pw = require('/opt/npm-tools/node_modules/playwright'); }
if (process.env.SC_BROWSER_EXECUTABLE) {
  const launch = pw.chromium.launch.bind(pw.chromium);
  pw.chromium.launch = (options = {}) => launch({ executablePath: process.env.SC_BROWSER_EXECUTABLE, ...options });
}
module.exports = pw;
