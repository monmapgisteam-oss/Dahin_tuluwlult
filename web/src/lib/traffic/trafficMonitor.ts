// Сэлбэ · suit/trafficMonitor. Хөдөлгүүр доторх зам тавих тоолуураас
// тусад нь зураг дээрх машин бүрийн хүлээлтийг симуляцийн секундээр хэмжинэ.
import { isBus, type Car, type Network } from "./engine";
import { makeJunctionMonitor } from "./junctionStats";
import { speedBin, trafficSnapshot } from "./trafficSnapshot";
import { ktmsSnapshot, type ktmsApproaches } from "./ktms";

export function makeTrafficMonitor(net: Network, ktms?: ReturnType<typeof ktmsApproaches>) {
  const junctions = makeJunctionMonitor(net, ktms);
  const waits = new WeakMap<Car, { current: number; total: number }>();
  return {
    advance(cars: readonly Car[], seconds: number) {
      for (const car of cars) {
        let wait = waits.get(car);
        if (speedBin(car.v) !== 0 || car.done) {
          if (wait) wait.current = 0;
          continue;
        }
        if (!wait) {
          wait = { current: 0, total: 0 };
          waits.set(car, wait);
        }
        wait.current += seconds;
        wait.total += seconds;
      }
    },
    snapshot(cars: readonly Car[]) {
      const total = cars.reduce((sum, car) => sum + (waits.get(car)?.total ?? 0), 0);
      return {
        ...trafficSnapshot(cars),
        buses: cars.reduce((n, car) => n + Number(isBus(car)), 0),
        meanWait: cars.length ? total / cars.length : 0,
        junctions: junctions.sample(cars, c => waits.get(c)?.current ?? 0),
        ktms: ktms ? ktmsSnapshot(ktms, cars) : undefined,
      };
    },
  };
}

export type TrafficMonitor = ReturnType<typeof makeTrafficMonitor>;
export type TrafficStats = ReturnType<TrafficMonitor["snapshot"]>;
