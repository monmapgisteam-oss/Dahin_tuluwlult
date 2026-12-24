import { runFields, type AirRequest, type AirResponse } from "./fields";

let task: ReturnType<typeof runFields> | undefined;

function send(result: AirResponse) {
  if (result.type === "hour") self.postMessage(result, { transfer: [result.field.values.buffer] });
  else self.postMessage(result);
}

self.onmessage = ({ data }: MessageEvent<AirRequest>) => {
  if (data.type === "start") {
    task?.stop();
    task = runFields(data.input, data.hour, data.when, send);
  } else {
    task?.priority(data.hour, data.when);
  }
};
