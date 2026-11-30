const SKILL_NAMES={banana:"קו הגוף",lean:"איזון",shoulder:"פתיחת כתפיים",elbow:"יישור מרפקים",sway:"יציבות",reach:"עלייה לאנך",arch:"קו הגוף בעלייה"};

const finite=(value,digits=1)=>Number.isFinite(value)?String(Number(value.toFixed(digits))):null;

export function buildCoachReport({hold=null,entry=null,recommendations=[],createdAt=new Date()}={}) {
  const lines=[
    "MOVALYT · סיכום תרגול עמידת ידיים",
    "נוצר: "+new Intl.DateTimeFormat("he-IL",{dateStyle:"long",timeStyle:"short"}).format(createdAt),
    "הערכה ניסיונית מצילום. אין להשתמש בה כאבחון או כתחליף להדרכה מקצועית.",
    ""
  ];
  const addScores=(scores,excluded=[])=>{
    for(const [key,value] of Object.entries(scores||{})){
      if(excluded.includes(key)||!SKILL_NAMES[key]||!Number.isFinite(value))continue;
      lines.push(SKILL_NAMES[key]+": "+Math.round(value)+" מתוך 100");
    }
  };
  if(hold){
    lines.push("החזקה", "ציון כולל: "+Math.round(hold.score)+" מתוך 100");
    const duration=finite(hold.duration);
    if(duration!==null)lines.push("משך: "+duration+" שניות");
    addScores(hold.scores,hold.swayMeasured?[]:["sway"]);
    if(!hold.swayMeasured)lines.push("יציבות: לא נמדדה בהחזקה הקצרה");
    lines.push("");
  }
  if(entry){
    lines.push("עלייה לעמידה", "ציון כולל: "+Math.round(entry.score)+" מתוך 100");
    const angle=finite(entry.minimumAngle);
    if(angle!==null)lines.push("הזווית הקרובה ביותר לאנך: "+angle+"° (הערכה דו־ממדית)");
    addScores(entry.scores);
    lines.push("");
  }
  const items=[...new Set(recommendations.filter(item=>typeof item==="string"&&item.trim()).map(item=>item.trim()))];
  if(items.length){lines.push("תרגילים והצעות לתרגול",...items.map(item=>"• "+item),"");}
  lines.push("הקובץ מכיל מדדים והמלצות בלבד. סרטון המקור ותמונות ממנו אינם מצורפים.");
  return lines.join("\n");
}
