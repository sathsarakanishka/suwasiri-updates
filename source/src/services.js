const services = [
  ["Head massage", 30, 2500],
  ["Neck and shoulder massage", 30, 3000],
  ["One arm massage", 30, 2500],
  ["One leg massage (without foot)", 30, 3000],
  ["One foot massage (knee to foot)", 30, 2500],
  ["Back massage", 30, 3000],
  ["Body massage (neck to toe)", 60, 5000],
  ["Full body massage (head to toe)", 90, 7000],
  ["Steam bath with oil massage", 90, 6000],
  ["Siro dhara (without oil)", 45, 1500],
  ["External vasti", 30, 2500],
  ["Sarwanga dhara (without oil)", 60, 2500],
  ["Pinda sweda", 60, 2500],
  ["Pichi chil (neck to toe)", 45, 7500],
  ["Pichi chil (one part)", 20, 2500]
].map(([name, durationMinutes, localPrice]) => ({
  id: `svc-${name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}`,
  name,
  durationMinutes,
  localPrice,
  foreignMultiplier: 2,
  active: true,
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString()
}));

module.exports = services;
