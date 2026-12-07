import { t } from "./i18n.js";
// UI review before dispatching the existing engine's unchanged file-change handler.
// Files/object URLs live only in memory; no upload, storage or inference happens here.
import {selectedExerciseId} from './analysis-selection.js';
const $=id=>document.getElementById(id),preview=$('uploadPreview'),review=$('uploadReview'),start=$('startReviewedAnalysis');
const captureQuestions=$('handstandCaptureQuestions');
const captureAngle=$('handstandCaptureAngle');
const captureFraming=$('handstandCaptureFraming');
const captureSupport=$('handstandCaptureSupport');

export function handstandCaptureConfirmed(){
  return captureAngle.value==='yes' && captureFraming.value==='yes' && captureSupport.value==='no';
}

function updateStartLabel(){
  if(selection!=='handstand') {
    start.textContent=t("upload-review.start-analysis");
    return;
  }
  start.textContent=handstandCaptureConfirmed()?t("upload-review.commence-analysis-and-measurement-technique"):t("upload-review.measuring-time-only");
}
let approvedInput=null,pendingInput=null,objectURL=null,selection=null,revision=0;
function clearReview(preserveInput=null){
  revision++;preview.pause();preview.removeAttribute('src');preview.load();
  if(objectURL)URL.revokeObjectURL(objectURL);
  objectURL=null;if(pendingInput&&pendingInput!==preserveInput)pendingInput.value='';pendingInput=null;
  for(const field of [captureAngle,captureFraming,captureSupport])field.value='unsure';
  captureQuestions.hidden=true;
  updateStartLabel();
  start.disabled=true;review.hidden=true;$('uploadReviewStatus').textContent='';
  delete review.dataset.state;$('replaceUpload').hidden=true;
  review.querySelector('.upload-preview').open=false;
}
function reviewError(message){
  preview.pause();preview.removeAttribute('src');preview.load();
  captureQuestions.hidden=true;
  review.hidden=false;review.dataset.state='error';start.disabled=true;
  $('uploadReviewStatus').textContent=message;$('replaceUpload').hidden=false;
}
// Presentation only: the engine owns outcomes, values and storage.
export function finishUploadReview(outcome){
  if(['scored','unreliable'].includes(outcome))return;
  const message=$('status').textContent;
  clearReview();
  if(outcome!=='cancelled'){
    reviewError(message);$('status').textContent='';
    requestAnimationFrame(()=>{
      if(location.hash==='#analyze')$('replaceUpload').focus({preventScroll:true});
    });
  }
}
$('replaceUpload').addEventListener('click',()=>$('file').click());
for(const id of ['file','cameraFile'])$(id).addEventListener('change',event=>{
  if(approvedInput===event.currentTarget){approvedInput=null;return;}
  event.stopImmediatePropagation();
  const input=event.currentTarget,file=input.files?.[0];if(!file)return;
  clearReview(input);pendingInput=input;selection=selectedExerciseId();const token=revision;
  review.hidden=false;captureQuestions.hidden=selection!=='handstand';updateStartLabel();$('uploadFileLabel').textContent=file.name;
  if(!file.size || (file.type && !file.type.startsWith('video/'))){reviewError(t("upload-review.select-a-valid-video-file-try"));return;}
  $('uploadReviewStatus').textContent=t("upload-review.checking-that-the-video-can-be");
  objectURL=URL.createObjectURL(file);preview.src=objectURL;
  preview.onloadedmetadata=()=>{
    if(token!==revision)return;
    const valid=Number.isFinite(preview.duration)&&preview.duration>0&&preview.duration<=120&&preview.videoWidth>0;
    start.disabled=!valid;
    if(!valid){reviewError(t("upload-review.a-proper-video-should-be-selected"));return;}
    $('uploadReviewStatus').textContent=t("upload-review.can-be-measured-even-when-conditions", { p0: preview.duration.toFixed(1) });
    if(location.hash==='#analyze'){
      $('upload-review-title').focus({preventScroll:true});
      review.scrollIntoView({block:'start',behavior:'instant'});
    }
  };
  preview.onerror=()=>{if(token===revision&&review.dataset.state!=='error')reviewError(t("upload-review.the-file-cannot-be-played-try"));};
},true);
captureQuestions.addEventListener('change',updateStartLabel);
start.addEventListener('click',()=>{
  if(start.disabled||!pendingInput)return;
  if(selection!==selectedExerciseId()){clearReview();return;}
  if(selection!=='handstand'&&!$('frontLeverSideView').checked){$('uploadReviewStatus').textContent=t("upload-review.before-proceeding-a-stable-side-shot");$('frontLeverSideView').focus();return;}
  preview.pause();start.disabled=true;approvedInput=pendingInput;
  pendingInput.dispatchEvent(new Event('change',{bubbles:true}));
});
$('discardUpload').addEventListener('click',clearReview);
$('exerciseSelect').addEventListener('change',clearReview);
window.addEventListener('hashchange',()=>{
  preview.pause();
  if(selection && selection!==selectedExerciseId())clearReview();
  if(location.hash==='#analyze'&&pendingInput?.files?.length)start.disabled=!Number.isFinite(preview.duration)||preview.duration<=0||preview.duration>120;
});
window.addEventListener('pagehide',clearReview);

// A deliberate new attempt starts with a fresh review, never a previous clip.
document.addEventListener('click',event=>{if(event.target.closest?.('a.next-attempt'))clearReview();});
