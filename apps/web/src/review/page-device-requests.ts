import type {DeviceTask} from "@/page-runtime/confirmations";
import {type PageRequest, PageRequestRefused} from "@/page-runtime/connection";
import {
  type DeviceUse,
  maximumRecordingSeconds,
  type PageResult,
} from "@/page-runtime/protocol";
import type {SendMotion} from "./page-motion.ts";
import {speechRecognition} from "./speech-recognition.ts";
import type {PageActions} from "./use-page-actions.ts";

/** A request that uses a function of the device. */
export type DeviceRequest = Extract<
  PageRequest,
  {operation: `device.${string}`}
>;

/** The functions that one request needs in the declaration. */
export function neededUses(request: DeviceRequest): readonly DeviceUse[] {
  switch (request.operation) {
    case "device.listen": return ["speech"];
    case "device.recordAudio": return ["microphone"];
    case "device.request": return request.names;
    case "device.takePhoto": return ["camera"];
    default: return ["motion"];
  }
}

/** Ask the person, and return only the result that the person accepted. */
export async function useDevice(
  {confirmations, motion}: Pick<PageActions, "confirmations" | "motion">,
  request: DeviceRequest,
  sendMotion: SendMotion,
): Promise<PageResult> {
  if (request.operation === "device.unwatchMotion") {
    motion.stop();
    return null;
  }
  if (request.operation === "device.watchMotion" && motion.isActive) {
    throw new PageRequestRefused("conflict");
  }
  const task = deviceTask(request);
  // Without the function, a question has no use.
  if (!hasFunction(task)) throw new PageRequestRefused("unavailable");
  const result = await confirmations().confirm("device", task);
  if (task.kind === "motion") await motion.start(sendMotion);
  return result;
}

function deviceTask(
  request: Exclude<DeviceRequest, {operation: "device.unwatchMotion"}>,
): DeviceTask {
  switch (request.operation) {
    case "device.listen": return {kind: "speech", language: request.language ?? null};
    case "device.recordAudio":
      return {
        kind: "recording",
        maximumSeconds: request.maximumSeconds ?? maximumRecordingSeconds,
      };
    case "device.request": return {kind: "permissions", names: [...new Set(request.names)]};
    case "device.takePhoto": return {kind: "photo"};
    default: return {kind: "motion"};
  }
}

function hasFunction({kind}: DeviceTask): boolean {
  switch (kind) {
    case "motion": return "DeviceMotionEvent" in window;
    case "permissions": return true;
    // A browser has no media devices on an address without HTTPS.
    case "photo": return "mediaDevices" in navigator;
    case "recording": return "mediaDevices" in navigator && "MediaRecorder" in window;
    default: return speechRecognition() !== null;
  }
}
