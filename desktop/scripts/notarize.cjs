'use strict';
const {execFileSync} = require('node:child_process');
// Developer ID signing runs only in the GitHub release job, which provides the keychain and App Store Connect API key.
function requireReleaseSigning() {
  if (process.env.GITHUB_ACTIONS !== 'true') throw Error('Developer ID signing runs only in the GitHub release job');
  for (const name of ['APPLE_SIGNING_IDENTITY', 'APPLE_KEYCHAIN', 'APPLE_API_KEY_PATH', 'APPLE_API_KEY_ID', 'APPLE_API_ISSUER_ID'])
    if (!process.env[name]) throw Error(`Developer ID signing requires ${name}`);
}
// A zip is notarized in place of the app it holds; the ticket is then stapled to that app.
// A team's first submissions can sit in Apple's queue for hours; later ones usually take minutes.
function notarize(file, staple = file) {
  const key = ['--key', process.env.APPLE_API_KEY_PATH, '--key-id', process.env.APPLE_API_KEY_ID, '--issuer', process.env.APPLE_API_ISSUER_ID];
  const result = JSON.parse(execFileSync('/usr/bin/xcrun', ['notarytool', 'submit', file, ...key, '--wait', '--timeout', '150m', '--output-format', 'json'], {encoding: 'utf8', maxBuffer: 1 << 24}));
  if (result.status !== 'Accepted') {
    let log = '';
    try {log = execFileSync('/usr/bin/xcrun', ['notarytool', 'log', result.id, ...key], {encoding: 'utf8', maxBuffer: 1 << 24});} catch {}
    throw Error(`Notarization ${result.status || 'failed'} for ${file}\n${log}`);
  }
  execFileSync('/usr/bin/xcrun', ['stapler', 'staple', staple], {stdio: 'inherit'});
}
module.exports = {notarize, requireReleaseSigning};
