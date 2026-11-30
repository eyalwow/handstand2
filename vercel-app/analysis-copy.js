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
  planche:'משפחת תרגילי כוח ושליטה על ידיים ישרות, מהטיה קדימה ועד להחזקה אופקית. ניתוח וידאו עדיין אינו זמין.',
  'front-lever':'משפחת החזקות מתחת למוט, עם התקדמות מטאק לגוף ישר. ניתוח ניסיוני בחמש וריאציות, ללא ציון.',
  'l-sit':'החזקה על ידיים ישרות עם הרמת הרגליים לפנים. ניתוח וידאו עדיין אינו זמין.'
});
export function instructionsFor(x) {
  if(x.id==='planche-lean')return ['מקם כפות ידיים על הרצפה ברוחב הכתפיים, בידיים ישרות.', 'מעמידת פלאנק, הטה כתפיים קדימה בהדרגה. אצבעות הרגליים נשארות על הרצפה.', 'אם המרפקים מתקפלים או כפות הרגליים עוזבות את הקרקע, הקטן את ההטיה וחזור לפלאנק גבוה.'];
  if(x.id==='handstand')return ['תרגל במרחב פנוי ועם דרך ירידה בטוחה; היעזר בקיר לפי הצורך.', 'דחוף את הרצפה, שמור ידיים ישרות וכתפיים פעילות.', 'אם המרפקים מתקפלים או שהירידה אינה נשלטת, חזור לתרגול בתמיכת קיר.', 'צלם מהצד את כל הגוף, כולל כניסה, החזקה וירידה. הניתוח אינו קובע אם נעזרת בקיר.'];
  if(x.familyId==='front-lever'||x.familyId==='planche'||x.familyId==='l-sit'){
    const lever=x.familyId==='front-lever',sit=x.familyId==='l-sit';
    const start=lever?'התחילו בתלייה פעילה על מוט יציב.':sit?'שבו בין מקבילים יציבים והניחו כפות ידיים לצד האגן.':'התחילו בתמיכה על כפות הידיים והטו את הכתפיים לפנים בהדרגה.';
    const move=lever?'הרימו אגן עד שהגו מתקרב לאופק.':sit?'דחפו מטה והרימו את האגן מהמושב.':'דחפו את הרצפה והעבירו משקל לפנים לפני ניתוק כפות הרגליים.';
    const easier=lever?(x.baseVariation==='tuck'?'תרגלו תלייה פעילה עם תמיכת רגליים.':'קצרו את המנוף בעזרת כינוס הברכיים.') :sit?'השאירו עקבים על הרצפה או כופפו ברכיים.':'תחילה תרגלו הטיה עם אצבעות הרגליים על הרצפה.';
    return [start,move+' '+(x.definition||''),lever?'בדקו אם האגן צונח בעוד הכתפיים נשארות בגובה קבוע.':'בדקו אם המרפקים מתקפלים בזמן ההחזקה.', 'להקלה: '+easier];
  }
  const name=skillNames[x.id]||x.name;
  if(exerciseSteps[name])return [exerciseSteps[name],...(x.source==='training'?[x.definition]:[])];
  return [skillSteps[x.id]||x.definition].filter(Boolean);
}

const skillNames={'pull-up':'מתח באחיזה עילית','chin-up':'מתח באחיזה תחתית','push-up':'שכיבות סמיכה',dip:'דיפס במקבילים','hollow-body':'החזקת הולו','ring-support':'החזקת תמיכה על טבעות','handstand-push-up':'שכיבות סמיכה בתמיכת עמידת ידיים לקיר','scapular-pull-up':'משיכת שכמות בתלייה','pistol-squat':'סקוואט אקדח','muscle-up':'מאסל אפ במתח'};
const skillSteps={'back-lever':'מתלייה הפוכה נשלטת כנסו ברכיים והורידו את האגן בהדרגה כשהחזה פונה לרצפה. התחילו בטאק ובטווח שכבר תרגלתם בהשגחה.',
'v-sit':'מתמיכה בישיבה דחפו את המשטח והרימו אגן. קרבו רגליים ישרות אל הגו תוך שמירה על תמיכה. התחילו באל־סיט עם ברכיים כפופות.',
'human-flag':'על עמוד מתאים הציבו ידיים במרחק זו מזו. דחפו ביד התחתונה ומשכו בעליונה. תרגלו תחילה עם רגליים נתמכות לפני הרמה הצידה.',
'dragon-flag':'בשכיבה על ספסל יציב אחזו בתמיכה מאחורי הראש. הרימו אגן והורידו גוף בשליטה על הגב העליון, בלי להעמיס על הצוואר. קצרו את המנוף בכיפוף ברכיים.',
'arch-hold':'שכבו על הבטן והאריכו ידיים לפנים. הרימו מעט ידיים ורגליים בלי להרים סנטר. להקלה הרימו זוג גפיים אחד בכל פעם.',
'toes-to-bar':'מתלייה יציבה הרימו רגליים לפנים ולכיוון המוט. הורידו בשליטה והמתינו לעצירת התנופה. התחילו בהרמת ברכיים.'};
