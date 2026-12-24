import { useEffect, useRef, useState } from "react";
import { getAir } from "./airStore";
import { runFields, type AirInput, type AirRequest, type AirResponse, type Day, type HourGrid, type When } from "./fields";

type Cache = {
  input: AirInput;
  hours: Record<When, HourGrid[]>;
  days: Partial<Record<When, Day>>;
};

export function useAirFields(input: AirInput | null, hour: number, when: When) {
  const [cache, setCache] = useState<Cache | null>(null);
  const task = useRef<ReturnType<typeof runFields> | null>(null);
  useEffect(() => {
    if (!input) return;
    let active = true;
    const receive = (message: AirResponse) => {
      if (!active) return;
      setCache(previous => {
        const state: Cache = previous?.input === input ? previous : { input, hours: { before: [], after: [] }, days: {} };
        const key = message.when;
        if (message.type === "day") return { ...state, days: { ...state.days, [key]: message.day } };
        const list = state.hours[key].slice();
        list[message.hour] = message.field;
        return { ...state, hours: { ...state.hours, [key]: list } };
      });
    };
    let worker: Worker | undefined;
    const fallback = () => {
      worker?.terminate();
      worker = undefined;
      const air = getAir();
      if (active) task.current = runFields(input, air.hour, air.when, receive);
    };
    try {
      worker = new Worker(new URL("./air.worker.ts", import.meta.url), { type: "module" });
      const send = (message: AirRequest) => worker?.postMessage(message);
      worker.onmessage = (e: MessageEvent<AirResponse>) => receive(e.data);
      worker.onerror = event => { event.preventDefault(); fallback(); };
      task.current = {
        priority: (h, w) => send({ type: "priority", hour: h, when: w }),
        stop: () => worker?.terminate(),
      };
      const air = getAir();
      send({ type: "start", input, hour: air.hour, when: air.when });
    } catch { fallback(); }
    return () => {
      active = false;
      task.current?.stop();
      task.current = null;
    };
  }, [input]);
  useEffect(() => { task.current?.priority(hour, when); }, [hour, when]);
  return cache?.input === input ? cache : null;
}
