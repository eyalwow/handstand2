// Replay identical, locally inferred poses through a baseline and candidate web build.
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { lstat, readFile, realpath, stat, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { basename, dirname, extname, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { ARCHIVE_PROTOCOL, PROBES, aggregateArchive, archiveCase, validateArchiveManifest } from './hold-validation-metrics.mjs';

const {values} = parseArgs({options:Object.fromEntries(
  ['baseline','candidate','manifest','media-dir','output','chromium','aggregate'].map(name => [name,{type:'string'}]),
)});
for (const name of ['baseline','candidate','manifest','media-dir','output']) {
  if (!values[name]) throw new Error('Missing --'+name);
}
const manifest = JSON.parse(await readFile(values.manifest,'utf8'));
const {clips} = manifest;
const archiveMode = manifest.protocol === ARCHIVE_PROTOCOL;
if (manifest.protocol && !archiveMode) throw new Error('Unsupported benchmark protocol');
if (archiveMode) {
  validateArchiveManifest(manifest);
  const repository = await realpath(fileURLToPath(new URL('../', import.meta.url)));
  const targets = [values.output, values.aggregate].filter(Boolean).map(filename => resolve(filename));
  if (new Set(targets).size !== targets.length) throw new Error('Choose distinct report files');
  for (const filename of targets) {
    const parent = await realpath(dirname(resolve(filename)));
    if (parent === repository || parent.startsWith(repository + sep))
      throw new Error('Keep archive benchmark reports outside the checkout');
    try {
      await lstat(filename);
      throw new Error('Choose a new report file: ' + basename(filename));
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
} else if (values.aggregate) throw new Error('--aggregate requires an archive benchmark manifest');
const baseline = resolve(values.baseline);
const media = resolve(values['media-dir']);
const require = createRequire(import.meta.url);
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const moduleAt = (root,file) => import(pathToFileURL(resolve(root,file)).href);
const {angle,median} = await moduleAt(baseline,'analysis-pipeline.js');
const mediaById = new Map();
for (const clip of clips) {
  if (!/^[\w-]+$/.test(clip.id) || clip.file !== basename(clip.file) || mediaById.has(clip.id))
    throw new Error('Invalid clip identity or filename');
  if (archiveMode && (clip.id !== clip.file.slice(0,-4) ||
      !/^case-\d+\.mp4$/.test(clip.file))) throw new Error('Use anonymized archive filenames');
  const mediaPath = resolve(media,clip.file);
  const hash = createHash('sha256').update(await readFile(mediaPath)).digest('hex');
  if (hash !== clip.sha256) throw new Error('Unexpected video bytes for '+clip.id);
  mediaById.set(clip.id,mediaPath);
}

const mime = {'.js':'text/javascript','.mjs':'text/javascript','.mp4':'video/mp4','.wasm':'application/wasm'};
const server=createServer(async (req,res) => {
  try {
    const pathname=new URL(req.url,'http://localhost').pathname;
    if (pathname==='/') return res.end('<!doctype html><body></body>');
    const localFile = pathname.startsWith('/media/') ? mediaById.get(pathname.slice(7))
      : resolve(baseline,'.'+pathname);
    if (!localFile || (!pathname.startsWith('/media/') && !localFile.startsWith(baseline+sep))) {
      res.writeHead(404).end();
      return;
    }
    const info=await stat(localFile);
    if (!info.isFile()) return res.writeHead(404).end();
    // Browsers issue byte-range requests for random-access MP4 seeking.
    const range=/^bytes=(\d+)-(\d*)$/.exec(req.headers.range ?? '');
    const start=range?Number(range[1]):0;
    const end=range?.[2]?Math.min(Number(range[2]),info.size-1):info.size-1;
    if (start>end) return res.writeHead(416,{'Content-Range':'bytes */'+info.size}).end();
    res.writeHead(range?206:200,{'Content-Length':end-start+1,'Accept-Ranges':'bytes',
      'Content-Type':mime[extname(localFile)] ?? 'application/octet-stream',
      ...(range?{'Content-Range':`bytes ${start}-${end}/${info.size}`}:{})});
    if (req.method==='HEAD') return res.end();
    const stream=createReadStream(localFile,{start,end});
    res.on('close',()=>stream.destroy());
    stream.on('error',()=>res.destroy());
    stream.pipe(res);
  } catch {
    res.writeHead(404).end();
  }
});

async function analysts(root) {
  const {measureHandstand}=await moduleAt(root,'handstand-measurement.js');
  const {analysisFor}=await moduleAt(root,'analysis-registry.js');
  return async (data, exerciseId, {sideViewConfirmed = true, preferSelectedVariation = true} = {}) => {
    if (exerciseId==='handstand') {
      const r=measureHandstand(data);
      const observedSide=r.variation?.side ?? r.timeline.observedSide ??
        (r.hold?.k?.shoulder===11?'left':r.hold?.k?.shoulder===12?'right':null);
      const elbowDegrees=r.hold ? 180-r.hold.val.elbow : r.variation?.angles.elbowDegrees ?? null;
      const shoulderDegrees=r.hold ? 180-r.hold.val.shoulder : r.variation?.angles.shoulderDegrees ?? null;
      const knee=observedSide ? r.variation?.angles[observedSide+'KneeDegrees'] : null;
      return {status:r.timing?'observed':'insufficient',reason:r.diagnostics.reason,hold:r.timing,
        observedSide,elbowDegrees,shoulderDegrees,angles:{elbow:elbowDegrees,shoulder:shoulderDegrees,knee},
        variation:r.variation?.pattern ?? (r.timing?'standard':null)};
    }
    const engine=analysisFor(exerciseId,{allowExperimental:true});
    if (!engine) return {status:'unavailable'};
    const module=await moduleAt(root,engine.module);
    const evaluate=module.analyzeHorizontalHold ?? module.analyzeFrontLever;
    const {status,reason,hold,metrics,variationStatus,detectedVariation}=
      evaluate({...data,exerciseId,sideViewConfirmed,preferSelectedVariation});
    const angles=metrics ? {elbow:metrics.elbowDegrees,shoulder:metrics.shoulderDegrees,
      knee:metrics.kneeDegrees,hip:metrics.hipDegrees} : {};
    return {status,reason,hold,metrics,variationStatus,detectedVariation,angles,
      variation:detectedVariation ?? null,observedSide:metrics?.observedSide};
  };
}

function compare(result, reference) {
  if (result.status==='unavailable') return {};
  const fields={};
  if (reference.hold && result.hold) {
    const midstamp=range=>(range[0]+range[1])/2;
    const referenceStart=midstamp(reference.hold.start), referenceEnd=midstamp(reference.hold.end);
    fields.absoluteError={
      start:Math.abs(result.hold.start-referenceStart),
      end:Math.abs(result.hold.end-referenceEnd),
      seconds:Math.abs(result.hold.seconds-(referenceEnd-referenceStart)),
    };
  }
  if (reference.elbow?.side===result.observedSide && Number.isFinite(result.elbowDegrees)) {
    const labels=reference.elbow.samples.map(({points})=>angle(...points.map(([x,y])=>({x,y}))));
    fields.elbowReferenceDegrees=median(labels);
    fields.elbowAbsoluteError=Math.abs(result.elbowDegrees-fields.elbowReferenceDegrees);
  }
  return fields;
}

async function archiveVersion(analyst, data, clip, probeGeometry) {
  const sideViewConfirmed=clip.camera==='side';
  const probes={};
  for (const id of Object.keys(PROBES)) probes[id]=await analyst(data,id,{sideViewConfirmed:sideViewConfirmed||probeGeometry,preferSelectedVariation:false});
  const conditioned=clip.truth?.exerciseId ? await analyst(data,clip.truth.exerciseId,{sideViewConfirmed}) : null;
  return {...archiveCase(clip,probes,conditioned),probes,conditioned};
}

const [before,after]=await Promise.all([analysts(baseline),analysts(values.candidate)]);
const buildHashes = archiveMode ? Object.fromEntries(await Promise.all(
  [baseline,values.candidate].map(async (root,i)=>[['baseline','candidate'][i],
    createHash('sha256').update(await readFile(resolve(root,'native-build.json'))).digest('hex')]),
)) : null;
await new Promise((done,fail)=>server.once('error',fail).listen(0,'127.0.0.1',done));
const url='http://127.0.0.1:'+server.address().port;
let browser;
const report={clips:[],chromium:null,...(archiveMode?{protocol:ARCHIVE_PROTOCOL,split:manifest.split,buildHashes}:{})};
try {
  browser=await chromium.launch({executablePath:values.chromium,headless:true});
  report.chromium=browser.version();
  const page=await browser.newPage();
  await page.route('**/*',route=>new URL(route.request().url()).origin===url
    ? route.continue() : route.abort());
  await page.goto(url);
  for (const clip of clips) {
    let data;
    try {
      data=await page.evaluate(async id => {
        const {PoseRuntime}=await import('/pose-runtime.js');
        const {loadVideo,sampleTimes}=await import('/video-sampling.js');
        const {scanHandstandFrames}=await import('/handstand-sampling.js');
        const video=document.createElement('video');
        document.body.append(video);
        const runtime=new PoseRuntime({initOptions:{preferredDelegate:'CPU'}});
        try {
          video.muted=true;
          await loadVideo(video,'/media/'+id);
          const {videoWidth:width,videoHeight:height,duration}=video;
          const canvas=document.createElement('canvas'), scale=Math.min(1,480/Math.max(width,height));
          canvas.width=Math.round(width*scale);
          canvas.height=Math.round(height*scale);
          const context=canvas.getContext('2d');
          const {delegate,execution}=await runtime.init();
          const sampled=await scanHandstandFrames({
            video,times:sampleTimes(duration),capture:async timestamp=>{
              context.drawImage(video,0,0,canvas.width,canvas.height);
              const {landmarks}=await runtime.detect(await createImageBitmap(canvas),undefined,timestamp);
              return landmarks?.map(p=>({x:p.x*width,y:p.y*height,v:p.v})) ?? null;
            },
          });
          return {width,height,duration,delegate,execution,clock:sampled.timestamps[0]?.clock,
            frames:sampled.frames,timestamps:sampled.timestamps.map(t=>t.actual)};
        } finally {
          runtime.terminate();
          video.remove();
        }
      },clip.id);
    } catch (error) {
      if (!archiveMode) throw error;
      const {id,camera,truth}=clip;
      report.clips.push({id,camera,truth,error:String(error.message).split('\n')[0]});
      console.log(clip.id,'video processing failed');
      continue;
    }
    if (archiveMode) {
      const {id,camera,truth}=clip;
      const baselineResult=await archiveVersion(before,data,clip,manifest.probeGeometry===true);
      const candidateResult=await archiveVersion(after,data,clip,manifest.probeGeometry===true);
      report.clips.push({id,camera,truth,clock:data.clock,duration:data.duration,execution:data.execution,
        samples:data.frames.length,poses:data.frames.filter(Boolean).length,baseline:baselineResult,candidate:candidateResult});
      console.log(id,candidateResult.blind.status);
      continue;
    }
    const results={};
    for (const [exerciseId,reference] of Object.entries(clip.reference)) {
      const baselineResult=await before(data,exerciseId), candidateResult=await after(data,exerciseId);
      results[exerciseId]={reference:reference.hold ?? null,
        baseline:{...baselineResult,...compare(baselineResult,reference)},
        candidate:{...candidateResult,...compare(candidateResult,reference)}};
    }
    report.clips.push({id:clip.id,sha256:clip.sha256,review:clip.review,
      duration:data.duration,delegate:data.delegate,execution:data.execution,clock:data.clock,
      samples:data.frames.length,poses:data.frames.filter(Boolean).length,results});
    console.log(clip.id,data.frames.length,Object.fromEntries(Object.entries(results).map(([id,r])=>
      [id,[r.baseline.status,r.candidate.status]])));
  }
  if (archiveMode) {
    report.aggregate=aggregateArchive(report.clips,{split:manifest.split,cohort:manifest.cohort,
      labelSet:manifest.labelSet,probeGeometry:manifest.probeGeometry===true,chromium:report.chromium,buildHashes});
    if (values.aggregate) await writeFile(values.aggregate,JSON.stringify(report.aggregate,null,2)+'\n',{flag:'wx'});
  }
} finally {
  await browser?.close();
  server.close();
  await writeFile(values.output, JSON.stringify(report,null,2)+'\n',archiveMode?{flag:'wx'}:undefined);
}
