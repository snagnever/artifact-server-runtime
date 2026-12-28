import {type ReactNode, useCallback, useEffect, useRef, useState} from "react";

import {currentLocale, formatNumber, type PlainMessage, t} from "@/language/language";
import type {ConfirmationAnswer, DeviceTask} from "@/page-runtime/confirmations";
import {
  type DevicePermission,
  type DeviceUse,
  maximumPhotoBytes,
  type PageErrorCode,
} from "@/page-runtime/protocol";

import {AcceptButton} from "./accept-button.tsx";
import {type PageMotion, requestMotionPermission} from "./page-motion.ts";
import {speechRecognition, type SpeechRecognizer} from "./speech-recognition.ts";

/*
 * The questions for the device. Review holds each stream, and a stream ends
 * when its question closes. The page gets only the accepted result.
 */

type Answer = (answer: ConfirmationAnswer) => void;

/** The longest side of a photo. */
const maximumPhotoSide = 2_560;

const useNames = {
  camera: "the camera",
  microphone: "the microphone",
  motion: "the motion sensor",
  speech: "speech recognition",
} as const satisfies Record<DeviceUse, PlainMessage>;

/** Show the question for one use of the device. */
export function DeviceQuestion(
  {answer, task}: {readonly answer: Answer; readonly task: DeviceTask},
) {
  switch (task.kind) {
    case "motion": return <MotionQuestion answer={answer} />;
    case "permissions": return <PermissionQuestion answer={answer} names={task.names} />;
    case "photo": return <PhotoQuestion answer={answer} />;
    case "recording":
      return <RecordingQuestion answer={answer} maximumSeconds={task.maximumSeconds} />;
    default: return <SpeechQuestion answer={answer} language={task.language} />;
  }
}

/** Show that a page receives movement, with a way to end it. */
export function MotionNotice({motion}: {readonly motion: PageMotion}) {
  return (
    <section aria-label={t("Movement")} className="as-page-data as-page-device__notice">
      <ActiveUse>{t("The page gets the movement of this device.")}</ActiveUse>
      <Action onClick={() => motion.stop()}>{t("Stop")}</Action>
    </section>
  );
}

/** A use of the device that failed, with the code that the page gets. */
interface DeviceFailure {
  readonly code: PageErrorCode;
  readonly text: string;
}

function deviceFailure(cause: unknown, use: DeviceUse): DeviceFailure {
  const name = t(useNames[use]);
  const refused = cause instanceof DOMException &&
    (cause.name === "NotAllowedError" || cause.name === "SecurityError");
  return refused
    ? {
      code: "declined",
      text: t("The browser did not allow {name}. You can change this in the settings of the browser for this site.", {name}),
    }
    : {code: "unavailable", text: t("This browser cannot use {name} now.", {name})};
}

function Failure({answer, failure}: {
  readonly answer: Answer;
  readonly failure: DeviceFailure;
}) {
  return (
    <>
      <p className="as-inspector-error" role="alert">{failure.text}</p>
      <div className="as-page-data__actions">
        <Action onClick={() => answer({code: failure.code})}>{t("Close")}</Action>
      </div>
    </>
  );
}

function Action({children, disabled = false, onClick, primary = false}: {
  readonly children: ReactNode;
  readonly disabled?: boolean;
  readonly onClick: () => void;
  readonly primary?: boolean;
}) {
  return (
    <button
      className={primary ? "as-button as-button--primary" : "as-button"}
      disabled={disabled}
      onClick={onClick}
      type="button"
    >
      {children}
    </button>
  );
}

function Cancel({answer}: {readonly answer: Answer}) {
  return <Action onClick={() => answer({code: "declined"})}>{t("Cancel")}</Action>;
}

function ActiveUse({children}: {readonly children: ReactNode}) {
  return <p className="as-page-device__active" role="status">{children}</p>;
}

/** Open one stream at a time, and end it when the question closes. */
function useMediaStream() {
  const stream = useRef<MediaStream | null>(null);
  const closed = useRef(false);
  const stop = useCallback((): void => {
    for (const track of stream.current?.getTracks() ?? []) track.stop();
    stream.current = null;
  }, []);
  useEffect(() => {
    closed.current = false;
    return () => {
      closed.current = true;
      stop();
    };
  }, [stop]);
  const open = useCallback(async (
    constraints: MediaStreamConstraints,
  ): Promise<MediaStream | null> => {
    stop();
    const opened = await navigator.mediaDevices.getUserMedia(constraints);
    stream.current = opened;
    if (!closed.current) return opened;
    // The person left while the browser asked for the permission.
    stop();
    return null;
  }, [stop]);
  return {open, stop};
}

function PhotoQuestion({answer}: {readonly answer: Answer}) {
  const [phase, setPhase] = useState<"ask" | "live" | "opening" | "taken">("ask");
  const [failure, setFailure] = useState<DeviceFailure | null>(null);
  const [photo, setPhoto] = useState<Blob | null>(null);
  const {open, stop} = useMediaStream();
  const video = useRef<HTMLVideoElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);

  const start = async (): Promise<void> => {
    setPhase("opening");
    setPhoto(null);
    try {
      const stream = await open({
        video: {facingMode: {ideal: "environment"}, width: {ideal: maximumPhotoSide}},
      });
      if (stream === null || video.current === null) return;
      video.current.srcObject = stream;
      await video.current.play();
      setPhase("live");
    } catch (cause) {
      stop();
      setFailure(deviceFailure(cause, "camera"));
    }
  };
  const take = (): void => {
    const [source, target] = [video.current, canvas.current];
    if (source === null || target === null) return;
    const scale = Math.min(
      1,
      maximumPhotoSide / Math.max(source.videoWidth, source.videoHeight),
    );
    target.width = Math.round(source.videoWidth * scale);
    target.height = Math.round(source.videoHeight * scale);
    target.getContext("2d")?.drawImage(source, 0, 0, target.width, target.height);
    stop();
    setPhase("taken");
    // A new image has no place or time of the camera.
    target.toBlob(setPhoto, "image/jpeg", 0.9);
  };

  if (failure !== null) return <Failure answer={answer} failure={failure} />;
  return (
    <>
      <h2>{t("Take a photo for this page?")}</h2>
      {phase === "live" ? <ActiveUse>{t("The camera is on.")}</ActiveUse> : null}
      {phase === "ask" ? <p>{t("The page gets the photo only after you accept it.")}</p> : null}
      <video
        aria-label={t("Camera")}
        className="as-page-device__picture"
        hidden={phase !== "live"}
        muted
        playsInline
        ref={video}
      />
      <canvas
        aria-label={t("Your photo")}
        className="as-page-device__picture"
        hidden={phase !== "taken"}
        ref={canvas}
        role="img"
      />
      <div className="as-page-data__actions">
        {phase === "live" ? <Action onClick={take} primary>{t("Take photo")}</Action> : null}
        {phase === "taken" ? (
          <>
            <AcceptButton
              disabled={photo === null}
              onClick={() => {
                if (photo === null) return;
                answer(photo.size > maximumPhotoBytes ? {code: "too_large"} : {result: photo});
              }}
            >
              {t("Use photo")}
            </AcceptButton>
            <Action onClick={() => void start()}>{t("Take again")}</Action>
          </>
        ) : null}
        {phase === "ask" || phase === "opening" ? (
          <AcceptButton disabled={phase === "opening"} onClick={() => void start()}>
            {t("Open camera")}
          </AcceptButton>
        ) : null}
        <Cancel answer={answer} />
      </div>
    </>
  );
}

function RecordingQuestion({answer, maximumSeconds}: {
  readonly answer: Answer;
  readonly maximumSeconds: number;
}) {
  const [phase, setPhase] = useState<"ask" | "opening" | "recording" | "taken">("ask");
  const [failure, setFailure] = useState<DeviceFailure | null>(null);
  const [recording, setRecording] = useState<{
    readonly content: Blob;
    readonly url: string;
  } | null>(null);
  const [seconds, setSeconds] = useState(0);
  const recorder = useRef<MediaRecorder | null>(null);
  const {open, stop} = useMediaStream();

  useEffect(() => () => {
    if (recording !== null) URL.revokeObjectURL(recording.url);
  }, [recording]);
  useEffect(() => {
    if (phase !== "recording") return undefined;
    const startedAt = performance.now();
    const timer = window.setInterval(() => {
      const elapsed = (performance.now() - startedAt) / 1_000;
      setSeconds(Math.floor(elapsed));
      if (elapsed >= maximumSeconds) recorder.current?.stop();
    }, 200);
    return () => window.clearInterval(timer);
  }, [maximumSeconds, phase]);

  const start = async (): Promise<void> => {
    setPhase("opening");
    setRecording(null);
    setSeconds(0);
    try {
      const stream = await open({audio: true});
      if (stream === null) return;
      const parts: Blob[] = [];
      const current = new MediaRecorder(stream);
      current.addEventListener("dataavailable", ({data}) => parts.push(data));
      current.addEventListener("stop", () => {
        stop();
        const content = new Blob(parts, {type: current.mimeType});
        setRecording({content, url: URL.createObjectURL(content)});
        setPhase("taken");
      }, {once: true});
      recorder.current = current;
      current.start();
      setPhase("recording");
    } catch (cause) {
      stop();
      setFailure(deviceFailure(cause, "microphone"));
    }
  };

  if (failure !== null) return <Failure answer={answer} failure={failure} />;
  return (
    <>
      <h2>{t("Record audio for this page?")}</h2>
      {phase === "ask" ? (
        <p>
          {t("The page gets the recording only after you accept it. It can have {seconds} seconds.", {
            seconds: formatNumber(Math.floor(maximumSeconds)),
          })}
        </p>
      ) : null}
      {phase === "recording" ? (
        <ActiveUse>{t("The microphone is on. {seconds} s", {seconds})}</ActiveUse>
      ) : null}
      {recording === null ? null : (
        <audio
          aria-label={t("Your recording")}
          className="as-page-device__audio"
          controls
          src={recording.url}
        />
      )}
      <div className="as-page-data__actions">
        {phase === "recording" ? (
          <Action onClick={() => recorder.current?.stop()} primary>{t("Stop recording")}</Action>
        ) : null}
        {recording === null ? null : (
          <>
            <AcceptButton onClick={() => answer({result: recording.content})}>
              {t("Use recording")}
            </AcceptButton>
            <Action onClick={() => void start()}>{t("Record again")}</Action>
          </>
        )}
        {phase === "ask" || phase === "opening" ? (
          <AcceptButton disabled={phase === "opening"} onClick={() => void start()}>
            {t("Record")}
          </AcceptButton>
        ) : null}
        <Cancel answer={answer} />
      </div>
    </>
  );
}

function SpeechQuestion({answer, language}: {
  readonly answer: Answer;
  readonly language: string | null;
}) {
  const [listening, setListening] = useState(false);
  const [failure, setFailure] = useState<DeviceFailure | null>(null);
  const [text, setText] = useState("");
  const recognizer = useRef<SpeechRecognizer | null>(null);
  useEffect(() => () => recognizer.current?.abort(), []);

  const start = (): void => {
    const Recognition = speechRecognition();
    if (Recognition === null) return;
    const current = new Recognition();
    current.continuous = true;
    current.interimResults = true;
    current.lang = language ?? currentLocale();
    current.addEventListener("result", ({results}) => {
      setText(Array.from(results, (result) => result[0]?.transcript ?? "").join("").trim());
    });
    current.addEventListener("error", ({error}) => {
      if (error === "aborted" || error === "no-speech") return;
      const refused = error === "not-allowed" || error === "service-not-allowed";
      setFailure(deviceFailure(refused ? new DOMException("", "NotAllowedError") : null, "speech"));
    });
    current.addEventListener("end", () => setListening(false));
    recognizer.current = current;
    setText("");
    setListening(true);
    current.start();
  };

  if (failure !== null) return <Failure answer={answer} failure={failure} />;
  return (
    <>
      <h2>{t("Write text from your speech for this page?")}</h2>
      <p>
        {t("Your browser can send the audio to a service of its vendor. This server and the page get no audio. The page gets the text only after you accept it.")}
      </p>
      {listening ? <ActiveUse>{t("The microphone is on.")}</ActiveUse> : null}
      {text === "" ? null : <blockquote className="as-page-device__text">{text}</blockquote>}
      <div className="as-page-data__actions">
        {listening ? (
          <Action onClick={() => recognizer.current?.stop()} primary>{t("Stop")}</Action>
        ) : null}
        {listening || text === "" ? null : (
          <AcceptButton onClick={() => answer({result: {text}})}>{t("Use text")}</AcceptButton>
        )}
        {listening || text !== "" ? null : (
          <AcceptButton onClick={start}>{t("Listen")}</AcceptButton>
        )}
        {listening || text === "" ? null : (
          <Action onClick={start}>{t("Listen again")}</Action>
        )}
        <Cancel answer={answer} />
      </div>
    </>
  );
}

function MotionQuestion({answer}: {readonly answer: Answer}) {
  const [failure, setFailure] = useState<DeviceFailure | null>(null);
  const allow = async (): Promise<void> => {
    try {
      if (await requestMotionPermission()) {
        answer({result: null});
        return;
      }
      setFailure(deviceFailure(new DOMException("", "NotAllowedError"), "motion"));
    } catch (cause) {
      setFailure(deviceFailure(cause, "motion"));
    }
  };
  if (failure !== null) return <Failure answer={answer} failure={failure} />;
  return (
    <>
      <h2>{t("Give the movement of this device to this page?")}</h2>
      <p>{t("The page gets the movement and the direction of the device until you stop it.")}</p>
      <div className="as-page-data__actions">
        <AcceptButton onClick={() => void allow()}>{t("Allow movement")}</AcceptButton>
        <Cancel answer={answer} />
      </div>
    </>
  );
}

function PermissionQuestion({answer, names}: {
  readonly answer: Answer;
  readonly names: readonly DeviceUse[];
}) {
  const [asking, setAsking] = useState(false);
  const ask = async (): Promise<void> => {
    setAsking(true);
    // Safari asks for movement only directly after the click.
    const ordered = names.toSorted((left, right) =>
      Number(right === "motion") - Number(left === "motion"));
    const answers = await Promise.all(
      ordered.map(async (name) => [name, await permissionOf(name)] as const),
    );
    answer({result: Object.fromEntries(answers)});
  };
  return (
    <>
      <h2>{t("Prepare this device for this page?")}</h2>
      <p>
        {t("Your browser asks you for {names}. The page gets no photo, sound, or movement now.", {
          names: names.map((name) => t(useNames[name])).join(", "),
        })}
      </p>
      <div className="as-page-data__actions">
        <AcceptButton disabled={asking} onClick={() => void ask()}>{t("Continue")}</AcceptButton>
        <Cancel answer={answer} />
      </div>
    </>
  );
}

async function permissionOf(name: DeviceUse): Promise<DevicePermission> {
  try {
    if (name === "motion") {
      if (!("DeviceMotionEvent" in window)) return "unavailable";
      return await requestMotionPermission() ? "granted" : "denied";
    }
    if (name === "speech" && speechRecognition() === null) return "unavailable";
    if (!("mediaDevices" in navigator)) return "unavailable";
    const stream = await navigator.mediaDevices.getUserMedia(
      name === "camera" ? {video: true} : {audio: true},
    );
    for (const track of stream.getTracks()) track.stop();
    return "granted";
  } catch (cause) {
    return deviceFailure(cause, name).code === "declined" ? "denied" : "unavailable";
  }
}
