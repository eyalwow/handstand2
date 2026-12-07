export function horizontalHoldCue(result, exercise) {
  const metrics = result.metrics;
  if (!metrics || !exercise || result.variationStatus === 'different') return null;
  if (metrics.elbowDegrees >= 142 && metrics.elbowDegrees < 158)
    return 'בחלון שנמדד נראה כיפוף במרפק. בניסיון הבא אפשר לבחור התקדמות קלה יותר ולצלם שוב כדי לבדוק שמרפקי התמיכה נשארים ישרים.';
  if (metrics.trunkTiltDegrees > 15 && exercise.baseVariation !== 'lean')
    return 'הגו נטה מהאופק בתמונה. בדקו שהמצלמה מאוזנת, ואז השוו בין מנח הכתפיים והאגן באמצע ההחזקה.';
  if (result.variationStatus === 'compatible' && result.detectedVariation === 'full' &&
      metrics.lineDeviationTorsoLengths > .22)
    return 'הקרסול הנראה התרחק מהמשך קו הגו. בניסיון הבא בדקו את קו הכתף, האגן והקרסול בצילום צד בשלב יציב.';
  return null;
}
