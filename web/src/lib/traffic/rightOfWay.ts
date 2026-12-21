import type { Pt } from './engine';

/** Уулзварын өмнө эгнээ тус бүрийн хамгийн эхний, гарах зайтай машин. */
export type Arrival = {
  i: number;
  edge: number;
  lane: number;
  heading: Pt;
  main: boolean;
  left: boolean;
  eta: number;
  age: number;
  committed: boolean;
};

// Газрын зургийн Y хойшоо өснө. Зүүн тийш явбал урдаас хойшоо
// чиглэсэн машин баруун гар талаас ирнэ.
function yieldsTo(a: Arrival, b: Arrival) {
  const [ax, ay] = a.heading, [bx, by] = b.heading;
  const dot = ax * bx + ay * by;
  if (dot < -0.7) return a.left && !b.left;
  return dot < 0.9 && ax * by - ay * bx > 0;
}

/** Зам тавих харьцаа тойрог үүсгэж болдог тул хосоор нь эрэмбэлэхгүй. */
export function firstArrival(candidates: Arrival[]): Arrival {
  if (candidates.length === 1) return candidates[0];
  let pool = candidates.filter(c => c.committed);
  if (!pool.length) {
    // Хожуу ирэх машинд зориулж хоосон уулзвар түгжихгүй.
    const first = Math.min(...candidates.map(c => c.eta));
    pool = candidates.filter(c => c.eta <= first + 1.8);
    if (pool.some(c => c.main)) pool = pool.filter(c => c.main);
    const free = pool.filter(a => !pool.some(b => a !== b && yieldsTo(a, b)));
    if (free.length) pool = free;
  }
  // Дөрвөн талаас зэрэг ирвэл удаан хүлээснийг сонгоно. Өгөгдлийн
  // дарааллаас үл хамаарах сүүлчийн шалгуур нь ирмэг, эгнээний дугаар.
  return pool.sort((a, b) => b.age - a.age || Math.round(a.eta * 100) - Math.round(b.eta * 100)
    || a.edge - b.edge || a.lane - b.lane)[0];
}
