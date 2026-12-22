// Build the motion packs the game runtime plays, from Bailey's motions in meebits-kit (MIT).
//
// One file per skeleton (male, female, visitor) in app/motions/. Each clip keeps the source's meaning: per frame,
// how far each listed bone has turned from the T-pose in the Meebit's own space, and how far the pelvis has moved.
// The axes are converted from Blender (Z up, facing -Y) to glTF (Y up, facing +Z), the same conversion the CDN models
// went through: (x, y, z) -> (x, z, -y). Quaternions are written in three.js order: x, y, z, w.
//
// Usage: node tools/build_motions.mjs [path to meebits-kit/blender/meebits_kit/motions]
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { homedir } from 'node:os';

const here = dirname(fileURLToPath(import.meta.url));
const SRC = process.argv[2] ?? join(homedir(), 'Projects/meebits-kit/blender/meebits_kit/motions');
const OUT = join(here, '..', 'app', 'motions');

// The names games use, the motion each one plays, and how many source frames to step (idles are slow, so every
// second frame of idle1 is plenty). idle5 is smaller but bent over, which reads as tired rather than idle.
const CLIPS = {
  idle: { source: 'idle1', step: 2 },
  walk: { source: 'walk1', step: 1 },
  run: { source: 'run1', step: 1 },
  greet: { source: 'greet4', step: 1 },
  chat: { source: 'chat1', step: 2 },
  chat2: { source: 'chat2', step: 2 },
  // Mirrored, because the lesson board stands on the other side of the character.
  present: { source: 'present1', step: 2, mirror: true },
};
const TYPES = ['male', 'female', 'visitor'];
const round = (v) => Math.round(v * 10000) / 10000;

mkdirSync(OUT, { recursive: true });
for (const type of TYPES) {
  let bones = null;
  const clips = {};
  for (const [name, { source, step, mirror }] of Object.entries(CLIPS)) {
    const src = JSON.parse(readFileSync(join(SRC, `${source}.json`), 'utf8'));
    const data = src.types[type];
    const rows = data.frames.filter((_, i) => i % step === 0);
    const names = Object.keys(rows[0]).filter((k) => k !== 'pelvis_offset');
    if (!bones) bones = names;
    if (names.join() !== bones.join()) throw new Error(`${source}: bone order differs`);
    const q = [];
    const p = [];
    for (const row of rows) {
      for (const b of bones) {
        const twin = mirror ? b.replace(/_([lr])$/, (_, s) => (s === 'l' ? '_r' : '_l')) : b;
        const [w, x, y, z] = row[twin];
        const m = mirror ? -1 : 1;
        q.push(round(x), round(m * z), round(m * -y), round(w));
      }
      const [ox, oy, oz] = row.pelvis_offset ?? [0, 0, 0];
      p.push(round(mirror ? -ox : ox), round(oz), round(-oy));
    }
    clips[name] = {
      source,
      fps: src.fps / step,
      loop: src.loop !== false,
      travel: Boolean(src.travel),
      speed: data.speed ?? 0,
      frames: rows.length,
      q,
      p,
    };
  }
  const pack = {
    about: "Bailey's motions for MeebCo, from meebits-kit (MIT). Axes: glTF, Y up, facing +Z. Quaternions x, y, z, w.",
    type,
    bones,
    clips,
  };
  const file = join(OUT, `${type}.json`);
  writeFileSync(file, JSON.stringify(pack));
  console.log(`${file}: ${Object.keys(clips).join(', ')}, ${(JSON.stringify(pack).length / 1024).toFixed(0)} KB`);
}
