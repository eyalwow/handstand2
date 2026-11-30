export const EXERCISE_PATHS=[
  {name:"עמידת ידיים",steps:[
    "עמידת ידיים עם הגב לקיר",
    "עמידת ידיים עם הפנים לקיר",
    "ניתוק אצבעות מקיר עם הפנים לקיר",
    "העברת משקל בעמידת ידיים ליד קיר",
    "עמידת ידיים חופשית"
  ]},
  {name:"פלאנץ׳",steps:[
    "פלאנק גבוה",
    "הטיית פלאנץ׳",
    "החזקת טאק פלאנץ׳",
    "החזקת טאק פתוח בפלאנץ׳",
    "החזקת פלאנץ׳ רגל אחת",
    "החזקת פלאנץ׳ סטרדל",
    "החזקת פלאנץ׳ מלא"
  ]},
  {name:"פרונט לבר",steps:[
    "תלייה פעילה",
    "החזקת טאק פרונט לבר",
    "החזקת טאק פתוח פרונט לבר",
    "החזקת רגל אחת פרונט לבר",
    "החזקת סטרדל פרונט לבר",
    "החזקת פרונט לבר מלא"
  ]}
];

export function progressionFor(exerciseName) {
  for(const path of EXERCISE_PATHS){
    const index=path.steps.indexOf(exerciseName);
    if(index>=0)return {name:path.name,steps:path.steps,index};
  }
  return null;
}
