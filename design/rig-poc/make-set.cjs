// Spec for the image set used by the three design directions (same rig, three treatments)
const fs = require('fs'), path = require('path');
const poses = {
  hs: { name: 'handstand', w: 560, h: 760, yaw: 18, fit: 1.04 },
  pl: { name: 'planche', w: 880, h: 520, yaw: 18, fit: 1.04 },
  tp: { name: 'tuckPlanche', w: 640, h: 520, yaw: 20, fit: 1.06 },
  fl: { name: 'frontLever', w: 880, h: 520, yaw: 18, fit: 1.04 },
  tf: { name: 'tuckFrontLever', w: 640, h: 520, yaw: 20, fit: 1.06 },
  pu: { name: 'pushTop', w: 880, h: 520, yaw: 18, fit: 1.04 },
};
const styles = {
  a: { style: 'studio', floor: 'rgba(198,247,106,.45)', line: '#c6f76a' },
  b: { style: 'clay', floor: 'rgba(35,48,79,.35)', line: '#ff5a36' },
  c: { style: 'chalk', floor: 'rgba(255,255,255,.55)', line: '#ffd23f' },
};
const jobs = [];
for (const [s, st] of Object.entries(styles)) {
  for (const [p, o] of Object.entries(poses)) {
    jobs.push({ out: `${s}_${p}`, ...o, style: st.style, floor: st.floor });
  }
  jobs.push({ out: `${s}_hs_line`, ...poses.hs, style: st.style, floor: st.floor, line: st.line });
}
fs.writeFileSync(path.join(__dirname, 'set.json'), JSON.stringify(jobs));
