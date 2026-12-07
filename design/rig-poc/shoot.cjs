// node shoot.cjs spec.json  — render poses to PNG; files are served from this folder via request routing
const path = require('path'), fs = require('fs');
const pw = require(path.join(process.env.APPDATA, 'npm/node_modules/@playwright/cli/node_modules/playwright'));
const dir = __dirname;
(async () => {
  const jobs = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
  const browser = await pw.chromium.launch({ args: ['--use-angle=d3d11', '--ignore-gpu-blocklist', '--enable-gpu'] });
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  const types = { '.html': 'text/html', '.js': 'text/javascript', '.glb': 'model/gltf-binary' };
  await page.route('http://rig.local/**', route => {
    const file = path.join(dir, decodeURIComponent(new URL(route.request().url()).pathname));
    if (!file.startsWith(dir) || !fs.existsSync(file)) return route.fulfill({ status: 404, body: '' });
    route.fulfill({ status: 200, contentType: types[path.extname(file)] || 'application/octet-stream', body: fs.readFileSync(file) });
  });
  await page.goto('http://rig.local/index.html');
  await page.waitForFunction('window.ready', null, { timeout: 60000 }).catch(() => { console.log(errors.join('\n')); process.exit(1); });
  fs.mkdirSync(path.join(dir, 'out'), { recursive: true });
  const meta = {};
  for (const j of jobs) {
    const r = await page.evaluate(o => window.render(o), j);
    const ext = r.data.startsWith('data:image/webp') ? '.webp' : '.png';
    fs.writeFileSync(path.join(dir, 'out', j.out + ext), Buffer.from(r.data.split(',')[1], 'base64'));
    meta[j.out] = { points: r.points, floorY: r.floorY };
  }
  fs.writeFileSync(path.join(dir, 'out', path.basename(process.argv[2]) + '.meta.json'), JSON.stringify(meta));
  const gpu = await page.evaluate(() => { const g = document.createElement('canvas').getContext('webgl2'); const x = g.getExtension('WEBGL_debug_renderer_info'); return x ? g.getParameter(x.UNMASKED_RENDERER_WEBGL) : 'unknown'; });
  console.log('rendered', jobs.length, '| gl:', gpu, errors.length ? '| errors: ' + errors.slice(0, 4).join(' ; ') : '');
  await browser.close();
})();
