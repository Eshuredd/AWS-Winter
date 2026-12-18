// Headless check of the browser simulator (spec risk "too little traffic"): does a stop at km 127
// make a queue that keeps growing and passes 1 km? Also: steady flow, no false stops at the toll plaza.
// Run: node scripts/sim_check.mjs
import { readFileSync } from "node:fs";
import { roadFromJson } from "../web/road.js";
import { Traffic } from "../web/sim.js";

const road = roadFromJson(JSON.parse(readFileSync(new URL("../src/route.json", import.meta.url))));
const run = (tr, seconds) => { for (let i = 0; i < seconds * 5; i++) tr.step(0.2); };

function queueTailKm(tr, cw, stopKm) {  // same walk as src/rules/queue.py, on ground truth
  const L = tr.lanes[cw], sInc = L.cw.sAt(stopKm);
  let tail = sInc;
  for (const v of [...L.vehicles].filter((v) => v.s <= sInc + 20).sort((a, b) => b.s - a.s)) {
    if (tail - v.s >= 150) break;
    if (v.v * 3.6 < 15) tail = Math.min(tail, v.s);
  }
  return L.cw.km(tail);
}

const crash = { kmFrom: 124, kmTo: 140 };
const tr = new Traffic(road, crash, { flow: 1200 });
run(tr, 120);
const n = tr.snapshot().length, conn = tr.connectedCount();
const speeds = tr.snapshot().map((v) => v.kmh).sort((a, b) => a - b);
console.log(`steady: ${n} vehicles on km 124-140, ${conn} connected, median ${speeds[n >> 1].toFixed(0)} km/h`);
const stopped = tr.stopAt("A2N", 127);
console.log(`stopped ${stopped.id} at km ${stopped.km.toFixed(2)}`);
let prev = stopped.km;
for (const min of [1, 2, 4, 6, 8, 10]) {
  run(tr, (min - (min > 1 ? [1, 2, 4, 6, 8, 10][[1, 2, 4, 6, 8, 10].indexOf(min) - 1] : 0)) * 60);
  const tail = queueTailKm(tr, "A2N", stopped.km);
  console.log(`t+${String(min).padStart(2)} min: queue ${((tail - stopped.km) * 1000).toFixed(0).padStart(5)} m long`);
  prev = tail;
}
const growth = (prev - stopped.km) * 1000 / 600;
console.log(`average growth ${growth.toFixed(2)} m/s over 10 min; passes 1 km: ${(prev - stopped.km) > 1}`);

const toll = new Traffic(road, { kmFrom: 88, kmTo: 104 }, { flow: 1200 });
let minNearBooth = Infinity, fastBeforeBooth = 0;
for (let i = 0; i < 600 * 5; i++) {
  toll.step(0.2);
  if (i % 20 === 0) for (const v of toll.snapshot()) if (Math.abs(v.km - 95) < 0.5) minNearBooth = Math.min(minNearBooth, v.kmh);
}
console.log(`toll stretch, 10 min: slowest speed within 500 m of the km 95 booth ${minNearBooth.toFixed(1)} km/h`);
