import { t, legacyText } from "./i18n.js";
import {exerciseSteps} from './exercise-steps.js';
// Presentation only. No exercise IDs, scoring thresholds or analysis dispatch change.
const familyNames = {'planche':'Planche','front-lever':'Front Lever','l-sit':'L-Sit'};
const variations = {tuck:'Tuck','advanced-tuck':'Advanced Tuck','super-advanced-tuck':'Super Advanced Tuck','one-leg':'One Leg',straddle:'Straddle',full:'Full',lean:'Lean'};
export function exerciseEnglish(x) {
  if(!x.variation || x.id==='handstand')return x.english;
  if(x.id==='planche-lean')return 'Planche Lean';
  return `${x.assistance==='band'?'Banded ':''}${variations[x.baseVariation]||x.variation} ${familyNames[x.familyId]||''}`.trim();
}
export const FAMILY_COPY = Object.freeze({
  planche:t("analysis-copy.family-of-strength-and-control-exercises"),
  'front-lever':t("analysis-copy.the-holding-family-under-the-pole"),
  'l-sit':t("analysis-copy.holding-on-straight-hands-with-your")
});
export function instructionsFor(x) {
  if(x.id==='planche-lean')return [t("analysis-copy.place-palms-on-the-floor-across"), t("analysis-copy.placing-plank-tilt-shoulders-forward-gradually"), t("analysis-copy.if-the-elbows-fold-or-the")];
  if(x.id==='handstand')return [t("analysis-copy.practice-free-space-and-with-a"), t("analysis-copy.push-the-floor-keep-your-hands"), t("analysis-copy.if-the-elbows-fold-or-the-2"), t("analysis-copy.take-a-picture-of-the-whole")];
  if(x.familyId==='front-lever'||x.familyId==='planche'||x.familyId==='l-sit'){
    const lever=x.familyId==='front-lever',sit=x.familyId==='l-sit';
    const start=lever?t("analysis-copy.start-by-actively-hanging-on-a"):sit?t("analysis-copy.sit-between-stable-parallels-and-place"):t("analysis-copy.start-by-supporting-the-palms-of");
    const move=lever?t("analysis-copy.raise-a-pelvis-until-the-goo"):sit?t("analysis-copy.push-down-and-lift-the-pelvis"):t("analysis-copy.push-the-floor-and-shift-weight");
    const easier=lever?(x.baseVariation==='tuck'?t("analysis-copy.practice-active-hanging-with-foot-support"):t("analysis-copy.shorten-the-lever-with-the-knee")) :sit?t("analysis-copy.leave-heels-on-the-floor-or"):t("analysis-copy.first-practice-tilting-with-your-toes");
    return [start,move+' '+(legacyText(x.definition)||''),lever?t("analysis-copy.check-if-the-pelvis-is-dropping"):t("analysis-copy.check-to-see-if-the-elbows"), t("analysis-copy.to-make-it-easier", { p0: easier })];
  }
  const name=skillNames[x.id]||x.name;
  if(exerciseSteps[name])return [legacyText(exerciseSteps[name]),...(x.source==='training'?[legacyText(x.definition)]:[])];
  return [skillSteps[x.id]||legacyText(x.definition)].filter(Boolean);
}

const skillNames={'pull-up':'מתח באחיזה עילית','chin-up':'מתח באחיזה תחתית','push-up':'שכיבות סמיכה',dip:'דיפס במקבילים','hollow-body':'החזקת הולו','ring-support':'החזקת תמיכה על טבעות','handstand-push-up':'שכיבות סמיכה בתמיכת עמידת ידיים לקיר','scapular-pull-up':'משיכת שכמות בתלייה','pistol-squat':'סקוואט אקדח','muscle-up':'מאסל אפ במתח'};
const skillSteps={'back-lever':t("analysis-copy.reverse-controlled-hangings-enter-the-knees"),
'v-sit':t("analysis-copy.from-sedentary-support-push-the-surface"),
'human-flag':t("analysis-copy.on-a-suitable-pole-put-hands"),
'dragon-flag':t("analysis-copy.lying-on-a-stable-bench-grab"),
'arch-hold':t("analysis-copy.lie-down-on-your-stomach-and"),
'toes-to-bar':t("analysis-copy.stable-suspension-lift-your-feet-forward")};
