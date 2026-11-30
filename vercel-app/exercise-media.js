// Verified illustrations, matched only to the movements they actually show.
export const illustrationSlugs = {
  "שכיבות סמיכה":"push-up",
  "מתח באחיזה עילית":"pull-up",
  "סקוואט משקל גוף":"bodyweight-squat",
  "פלאנק על אמות":"plank",
  "מכרע לפנים":"forward-lunge",
  "שכיבות סמיכה בשיפוע":"incline-push-up",
  "שכיבות סמיכה על הברכיים":"knee-push-up",
  "שכיבות סמיכה בירידה":"decline-push-up",
  "שכיבות סמיכה רחבות":"wide-push-up",
  "שכיבות סמיכה פייק":"pike-push-up",
  "שכיבות סמיכה פייק ברגליים מוגבהות":"feet-elevated-pike-push-up",
  "תלייה פסיבית":"dead-hang",
  "תלייה פעילה":"active-hang",
  "משיכת שכמות בתלייה":"scapular-pull-up",
  "מתח באחיזה תחתית":"chin-up",
  "חתירה במוט נמוך":"inverted-row",
  "החזקת הולו":"hollow-body-hold",
  "פלאנק צד":"side-plank",
  "דד באג":"dead-bug",
  "בירד דוג":"bird-dog",
  "כפיפות ברכיים בתלייה":"hanging-knee-raise",
  "גשר ישבן":"glute-bridge",
  "גשר ישבן ברגל אחת":"single-leg-glute-bridge",
  "תנועת חתול ופרה":"cat-cow-stretch",
  "ג׳אמפינג ג׳קס":"jumping-jack",
  "טיפוס הרים":"mountain-climber",
  "עליות תאומים בעמידה":"calf-raise"
};

// Reviewed full-variation art already used by the analysis catalogue. Reuse it
// only when the training exercise names the same movement and apparatus.
export const anatomySlugs = Object.freeze({
  "עמידת ידיים חופשית":"handstand-corrected",
  "מאסל אפ במתח":"muscle-up",
  "הטיית פלאנץ׳":"planche-lean",
  "החזקת טאק פלאנץ׳":"tuck-planche",
  "החזקת טאק פתוח בפלאנץ׳":"advanced-tuck-planche",
  "החזקת פלאנץ׳ רגל אחת":"one-leg-planche",
  "החזקת פלאנץ׳ סטרדל":"straddle-planche",
  "החזקת פלאנץ׳ מלא":"full-planche",
  "החזקת טאק פרונט לבר":"tuck-front-lever",
  "החזקת רגל אחת פרונט לבר":"one-leg-front-lever",
  "החזקת פרונט לבר מלא":"full-front-lever",
  "L-sit עם ברכיים כפופות":"tuck-l-sit",
  "החזקת L בישיבה על מקבילים":"l-sit"
});

// Original pose diagrams are visibly labelled as schematics in the UI.
// They do not imply that a movement has been professionally verified.
export const schematicExerciseIds = Object.freeze({
  "עמידת ידיים עם הפנים לקיר":"wallFacing",
  "עמידת ידיים עם הגב לקיר":"wallBack",
  "עליות נשלטות לעמידת ידיים":"wallKick",
  "ניתוק עקבים מהקיר":"toePull",
  "ניתוק אצבעות מקיר עם הפנים לקיר":"toePullWall",
  "הליכת ידיים לכיוון הקיר":"wallWalk",
  "העברת משקל בעמידת ידיים ליד קיר":"handstandWeightShift",
  "שכיבות סמיכה צרות":"diamond",
  "דיפס עם תמיכת רגליים":"dipAssisted",
  "מתח בעזרת רגליים":"pullAssisted",
  "ירידות איטיות ממתח":"negativePull",
  "העברות משקל על כפות הידיים":"wrist",
  "החלקת ידיים על קיר":"shoulder",
  "סקוואט מפוצל":"split",
  "מכרע לאחור":"reverseLunge",
  "עליות תאומים ברגל אחת":"calf"
});
