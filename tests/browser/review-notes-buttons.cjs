// The bundled code review's Copy, Clear done and Clear all read as buttons: each has an outline and, in
// the Notes tab, an icon. Clear done turns green and Clear all red on hover, and the row stays on one line beside the Notes
// heading in the tab down to 390px and in the 300px column beside the diff, where the icons give way.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const net = require('node:net');
const {once} = require('node:events');
const {spawn, execFileSync} = require('node:child_process');
const {chromium} = require('playwright');
const evidence = require('./evidence.cjs');
const root = path.resolve(__dirname, '../..'), state = fs.mkdtempSync(path.join(os.tmpdir(), 'ad-browser-review-notes-buttons-'));
const python = process.env.AGENT_DESK_TEST_PYTHON || 'python3';
let server, browser;
(async () => {
  const project = path.join(state, 'project');fs.mkdirSync(project);
  const git = (...args) => execFileSync('git', args, {cwd: project, env: {...process.env, GIT_AUTHOR_NAME: 'Fixture', GIT_AUTHOR_EMAIL: 'fixture@example.com', GIT_COMMITTER_NAME: 'Fixture', GIT_COMMITTER_EMAIL: 'fixture@example.com'}});
  git('init', '-q', '-b', 'main');fs.writeFileSync(path.join(project, 'app.py'), 'def greet(name):\n    return "hello " + name\n');
  git('add', '.');git('commit', '-q', '-m', 'Fixture');
  fs.writeFileSync(path.join(project, 'app.py'), 'def greet(name):\n    return f"hello {name}"\n');
  const env = {...Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('AGENT_DESK_'))),
    REVIEW_APP_HOME: path.join(state, 'notes'), GROUND_CONTROL_DATA_DIR: path.join(state, 'submissions'), REVIEW_APP_USER: 'Fixture reviewer'};
  const app = path.join(root, 'agent_desk/plugins/code-review/review_app.py');
  const notes = execFileSync(python, [app, project, '--notes-path'], {env, encoding: 'utf8'}).trim();
  fs.mkdirSync(path.dirname(notes), {recursive: true});
  const note = (id, status, comment) => ({kind: 'line', file: 'app.py', comment, author: 'Fixture reviewer', side: 'new', start: 2, end: 2,
    suggestion: null, id, created: '2026-12-03 21:00:00', status, quote: '    return f"hello {name}"'});
  fs.writeFileSync(notes, JSON.stringify({repo: project, round: 1, annotations: [note(1, 'addressed', 'Fixture note that was addressed'), note(2, 'open', 'Fixture note still open')]}));
  const reservation = net.createServer();reservation.listen(0, '127.0.0.1');await once(reservation, 'listening');
  const port = reservation.address().port;await new Promise(resolve => reservation.close(resolve));
  server = spawn(python, [app, project, '--port', String(port), '--no-browser'], {env, stdio: 'ignore'});
  const base = `http://127.0.0.1:${port}/`;
  for (let i = 0; i < 100; i++) {try {if ((await fetch(base)).ok) break;} catch {}await new Promise(resolve => setTimeout(resolve, 100));}

  browser = await chromium.launch({executablePath: process.env.CHROME_PATH, headless: true});
  const page = await browser.newPage({viewport: {width: 690, height: 420}}), errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(base);await page.click('#tab-notes');await page.waitForSelector('#notes .note, #notes [data-id]');
  const ids = ['#copy', '#cleardone', '#clearall'];
  for (const width of [690, 390]) {
    await page.setViewportSize({width, height: 420});await page.waitForTimeout(150);
    await page.locator('.noteshead').screenshot({path: evidence(`review-notes-buttons-${width}.png`)});
  }
  for (const width of [690, 390]) {
    await page.setViewportSize({width, height: 420});await page.waitForTimeout(150);
    const head = await page.locator('.noteshead').boundingBox(), title = await page.locator('#cnt').boundingBox();
    for (const id of ids) {
      const look = await page.locator(id).evaluate(b => {const s = getComputedStyle(b);return {border: parseFloat(s.borderTopWidth), color: s.borderTopColor, icon: !!b.querySelector('svg'), height: b.getBoundingClientRect().height};});
      assert.ok(look.border >= 1 && !/rgba\(.*, 0\)$/.test(look.color), `${id} has a visible outline at ${width}px`);
      assert.ok(look.icon, `${id} has an icon`);
      assert.ok(look.height >= 22, `${id} is at least 22px tall`);
      const box = await page.locator(id).boundingBox();
      assert.ok(box.x >= title.x + title.width && box.x + box.width <= head.x + head.width + 0.5, `${id} sits beside the heading, inside the panel at ${width}px`);
      assert.ok(Math.abs(box.y + box.height / 2 - (title.y + title.height / 2)) <= 2, `${id} is on the heading's line at ${width}px`);
    }
  }
  // Wide enough for the notes to sit in their 300px column beside the diff.
  await page.click('#tab-changes');await page.setViewportSize({width: 1280, height: 600});await page.waitForTimeout(150);
  assert.ok(await page.locator('#side').evaluate(side => getComputedStyle(side).width === '300px'), 'the notes are the side column');
  const head = await page.locator('.noteshead').boundingBox(), title = await page.locator('#cnt').boundingBox();
  for (const id of ['#copy', '#cleardone', '#clearall']) {
    const box = await page.locator(id).boundingBox();
    assert.ok(box.x >= title.x + title.width && box.x + box.width <= head.x + head.width + 0.5 && Math.abs(box.y + box.height / 2 - (title.y + title.height / 2)) <= 2, `${id} fits on the heading's line in the 300px column`);
  }
  await page.locator('.noteshead').screenshot({path: evidence('review-notes-buttons-column-1280.png')});
  await page.click('#tab-notes');await page.setViewportSize({width: 690, height: 420});
  const quiet = await page.locator('#clearall').evaluate(b => getComputedStyle(b).color);
  await page.hover('#clearall');await page.waitForTimeout(200);
  const hot = await page.locator('#clearall').evaluate(b => getComputedStyle(b).color);
  assert.notEqual(hot, quiet);assert.equal(hot, 'rgb(230, 103, 103)', 'Clear all turns red on hover: it archives everything');
  await page.locator('.noteshead').screenshot({path: evidence('review-notes-buttons-clearall-hover.png')});
  await page.hover('#cleardone');await page.waitForTimeout(200);
  assert.equal(await page.locator('#cleardone').evaluate(b => getComputedStyle(b).color), 'rgb(95, 185, 142)', 'Clear done turns green on hover');
  for (const id of ['#cleardone', '#clearall']) {
    await page.hover(id);await page.waitForTimeout(200);
    const fill = await page.locator(id).evaluate(b => getComputedStyle(b).backgroundColor);
    assert.match(fill, /^(?:rgba|color)\(.*(?:0\.1[0-9]|\/ 0\.1[0-9])/, `${id} gets a soft tinted background on hover, not a hollow one (${fill})`);
  }
  await page.hover('#cleardone');await page.waitForTimeout(200);
  await page.locator('.noteshead').screenshot({path: evidence('review-notes-buttons-cleardone-hover.png')});
  // At 2x, as on a Retina screen: the tinted hover with its softer border.
  const retina = await browser.newPage({viewport: {width: 690, height: 420}, deviceScaleFactor: 2});
  await retina.goto(base);await retina.click('#tab-notes');await retina.waitForSelector('#notes [data-id]');
  for (const [id, name] of [['#cleardone', 'cleardone'], ['#clearall', 'clearall']]) {
    await retina.hover(id);await retina.waitForTimeout(200);
    await retina.locator(id).screenshot({path: evidence(`review-notes-buttons-${name}-hover-2x.png`)});
  }
  await retina.close();
  await page.click('#cleardone');await page.waitForFunction(() => document.querySelectorAll('#notes [data-id]').length === 1, null, {timeout: 5000}).catch(() => {});
  const left = JSON.parse(fs.readFileSync(notes, 'utf8')).annotations.map(a => [a.id, a.status]);
  assert.deepEqual(left.filter(([, s]) => s !== 'archived'), [[2, 'open']], 'Clear done still archives the addressed note and keeps the open one');
  assert.deepEqual(errors, []);
  console.log('PASS: review notes Copy / Clear done / Clear all: outlined with icons, red Clear all on hover, one line beside Notes at 690 and 390px; Clear done still works');
})().catch(error => {console.error(error);process.exitCode = 1;}).finally(async () => {
  if (browser) await browser.close();
  if (server?.exitCode === null) {const stopped = once(server, 'exit');server.kill('SIGINT');await stopped;}
  console.log('Browser fixture:', state);
});
