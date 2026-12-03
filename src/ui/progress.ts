/** Shows what the model is doing, for how long, and keeps a log that can be copied into a bug report. */
import { duration } from "./format";

const QUIET_AFTER = 90_000;

export function createProgress(el: { status: HTMLElement; timing: HTMLElement; log: HTMLElement }) {
  let started = 0;
  let heard = 0;
  let timer: number | undefined;
  let last = "";

  function note(message: string) {
    el.log.textContent += `${duration(Date.now() - started).padStart(7)}  ${message}\n`;
  }

  function tick() {
    const quiet = Date.now() - heard;
    el.timing.textContent =
      `${duration(Date.now() - started)} elapsed` +
      (quiet > QUIET_AFTER
        ? `. No news for ${duration(quiet)}: it may be very slow or stuck. You can keep waiting, or Cancel and use Standard.`
        : "");
  }

  return {
    start() {
      clearInterval(timer);
      started = heard = Date.now();
      last = "";
      el.log.textContent = "";
      note(navigator.userAgent);
      timer = window.setInterval(tick, 1000);
      tick();
    },
    /** `key` groups repeated updates, such as a running token count, into one log line. */
    show(message: string, key = message) {
      heard = Date.now();
      el.status.textContent = message;
      if (key !== last) note(message);
      last = key;
    },
    note(message: string) {
      heard = Date.now();
      note(message);
    },
    finish(message: string) {
      clearInterval(timer);
      el.status.textContent = message;
      note(message);
      el.timing.textContent = `${duration(Date.now() - started)} in total`;
    },
  };
}
