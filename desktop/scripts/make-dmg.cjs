'use strict';
const fs = require('node:fs');
const path = require('node:path');
const {execFileSync} = require('node:child_process');
const root = path.resolve(__dirname, '..');
const source = path.join(root, `out/Agent Desk-darwin-${process.arch}/Agent Desk.app`);
if (!fs.existsSync(source)) throw Error(`Package the ${process.arch} app before creating the DMG`);
const staging = fs.mkdtempSync(path.join(root, '.build/dmg-'));
fs.cpSync(source, path.join(staging, 'Agent Desk.app'), {recursive: true, dereference: false, verbatimSymlinks: true});
fs.symlinkSync('/Applications', path.join(staging, 'Applications'));
const output = path.join(root, `out/make/Agent-Desk-${process.arch}.dmg`);
fs.mkdirSync(path.dirname(output), {recursive: true});
// hdiutil create sometimes fails with "Resource busy" while macOS still holds the image it is building
// (seen on GitHub's macOS runners). That passes on a retry a few seconds later.
for (let attempt = 1; ; attempt++) {
  try {
    execFileSync('/usr/bin/hdiutil', ['create', '-volname', 'Agent Desk', '-srcfolder', staging, '-format', 'UDZO', '-ov', output], {stdio: 'inherit'});
    break;
  } catch (error) {
    if (attempt === 4) throw error;
    console.error(`hdiutil create failed (attempt ${attempt} of 4); trying again in ${attempt * 5}s`);
    execFileSync('/bin/sleep', [String(attempt * 5)]);
  }
}
if (process.env.AGENT_DESK_APPLE_SIGNING === '1') {
  const {notarize, requireReleaseSigning} = require('./notarize.cjs');
  requireReleaseSigning();
  execFileSync('/usr/bin/codesign', ['--sign', process.env.APPLE_SIGNING_IDENTITY, '--keychain', process.env.APPLE_KEYCHAIN, '--timestamp', output], {stdio: 'inherit'});
  notarize(output);
  execFileSync('/usr/bin/hdiutil', ['verify', output], {stdio: 'inherit'});
}
console.log(output);
