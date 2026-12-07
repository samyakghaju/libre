import { summary, tyre, fw, tor, cg, all } from './cs-sweep';
for (const h of [0.28, 0.31]) for (const k of [350, 500, 700, 1000]) summary(`7/6 fw42 cg${h} tor${k}`, all(tyre(7, 6), fw(0.42), cg(h), tor(k)));
