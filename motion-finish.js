(() => {
  "use strict";

  // A clip has two parts: the middle, which keeps going the way the tool set it
  // up, and the finish, which leaves that pattern and heads for the last picture.
  // Tools keep drawing in their own seconds ("content time"); this module owns
  // the finish controls and turns seconds of the clip into content time.
  const CONTROL_IDS = ["finishStyle", "finishMode", "finishShare", "finishSpeed", "finishEnding", "finishDuration", "finishColor", "finishLength"];
  const MIN_TOTAL = 0.5;
  const RAMP_SECONDS = 0.4;

  const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
  const seconds = (value) => `${value.toFixed(1)} 秒`;

  // Content passed after `time` seconds of a finish running at `speed`. The speed
  // is eased in over `ramp` of content, so nothing jumps where the finish begins.
  function warped(time, speed, ramp) {
    if (Math.abs(speed - 1) < 0.001) return time;
    const growth = (speed - 1) / ramp;
    const rampTime = Math.log(speed) / growth;
    return time < rampTime ? (Math.exp(growth * time) - 1) / growth : ramp + (time - rampTime) * speed;
  }

  function warpedLength(length, speed, ramp) {
    if (Math.abs(speed - 1) < 0.001) return length;
    return Math.log(speed) / ((speed - 1) / ramp) + (length - ramp) / speed;
  }

  // One of these describes the content:
  //   getPieces() -> { ranks, interval, moveTime }  things that land one by one
  //   getLoop()   -> { length, landing?, active? }  a seamless loop
  //   getPlan()   -> { end, finishStart?, continues? }  anything else
  // getPlan may return null to fall back to getLoop.
  function createFinish(options) {
    const controls = {};
    CONTROL_IDS.forEach((id) => { controls[id] = document.querySelector(`#${id}`); });
    const outputs = {
      share: document.querySelector("#finishShareValue"),
      speed: document.querySelector("#finishSpeedValue"),
      duration: document.querySelector("#finishDurationValue"),
      length: document.querySelector("#finishLengthValue"),
      summary: document.querySelector("#finishSummary"),
      ending: document.querySelector("#finishEndingControl"),
      details: document.querySelector("#finishLoopDetails"),
      lengthControl: document.querySelector("#finishLengthControl"),
      colorControl: document.querySelector("#finishColorControl"),
      preview: document.querySelector("#finishPreview"),
    };
    let current = null;
    // Settings saved before the finish existed only knew one overall length.
    // What was left of it after the middle becomes the finish, once the content
    // is there to be measured.
    let legacyTotal = null;

    const number = (name, fallback) => (controls[name] ? Number(controls[name].value) : fallback);

    function piecesPlan() {
      const { ranks, interval, moveTime } = options.getPieces();
      if (!ranks.length) return { end: 0, finishStart: 0, empty: true };
      const last = Math.max(...ranks);
      const first = clamp(Math.round((last + 1) * (1 - number("finishShare", 100) / 100)), 0, last);
      const together = controls.finishStyle?.value === "together";
      return {
        end: (together ? first : last) * interval + moveTime,
        finishStart: first * interval,
        count: ranks.filter((rank) => rank >= first).length,
        delay: (rank) => interval * (together ? Math.min(rank, first) : rank),
      };
    }

    function loopPlan() {
      const { length, landing } = options.getLoop();
      const ending = controls.finishEnding.value;
      if (ending === "loop") return { ending, end: length, finishStart: length, finish: 0, hold: 0, continues: true };
      let finish = number("finishDuration", 2);
      const distance = landing ?? finish / 2;
      // Slower than this and the curve would overshoot the landing and come back.
      if (ending === "slow") finish = Math.min(finish, distance * 3);
      return { ending, end: length + finish, finishStart: length, finish, distance, continues: true };
    }

    function plan() {
      const next = options.getPieces ? piecesPlan() : { ...options.getPlan?.() ?? loopPlan() };
      next.finishStart ??= next.end * (1 - number("finishShare", 0) / 100);
      const length = Math.max(0, next.end - next.finishStart);
      const speed = number("finishSpeed", 100) / 100;
      next.ramp = Math.max(0.001, Math.min(RAMP_SECONDS, length / 2));
      next.speed = length > 0.01 ? speed : 1;
      next.finish ??= warpedLength(length, next.speed, next.ramp);
      if (legacyTotal !== null && !next.empty && controls.finishLength) {
        controls.finishLength.value = String(Math.round(clamp(legacyTotal - next.finishStart, 0, 90) * 10) / 10);
        legacyTotal = null;
      }
      // The finish always lasts as long as its own motion needs, and rests on the
      // last picture for the remainder.
      next.hold ??= Math.max(0, number("finishLength", 0) - next.finish);
      next.total = Math.max(MIN_TOTAL, next.finishStart + next.finish + next.hold);
      current = next;
      return next;
    }

    // Content time shown at `time` seconds into the clip.
    function contentAt(time) {
      const { ending, end, finishStart, finish, speed, ramp, distance, continues } = plan();
      if (time <= finishStart || ending === "loop" || ending === "fade") return continues ? time : Math.min(time, end);
      const local = time - finishStart;
      if (ending === "slow") {
        // Leaves at the loop's own speed and arrives at `distance` standing still.
        const u = clamp(local / finish, 0, 1);
        return finishStart + finish * u * (1 - u) ** 2 + distance * u * u * (3 - 2 * u);
      }
      const content = finishStart + warped(local, speed, ramp);
      return continues ? content : Math.min(content, end);
    }

    function describe({ ending, finishStart, finish, hold }) {
      if (ending === "loop") return `1周 ${seconds(finishStart)}。末尾と先頭がつながります。`;
      return `途中 ${seconds(finishStart)} → 仕上げ ${seconds(finish + hold)}（うち停止 ${seconds(hold)}）`;
    }

    function update() {
      const next = plan();
      const share = number("finishShare", 100);
      if (outputs.share) outputs.share.value = `${share}% · ${next.count ? `${next.count}${options.unit || "個"}` : seconds(next.end - next.finishStart)}`;
      if (outputs.speed) outputs.speed.value = `${controls.finishSpeed.value}% · ${seconds(next.finish)}`;
      if (outputs.duration) outputs.duration.value = seconds(number("finishDuration", 0));
      if (outputs.length) outputs.length.value = seconds(number("finishLength", 0));
      if (outputs.ending) outputs.ending.hidden = !next.ending;
      if (outputs.details) outputs.details.hidden = !next.ending || next.ending === "loop";
      if (outputs.lengthControl) outputs.lengthControl.hidden = next.ending === "loop";
      if (outputs.colorControl) outputs.colorControl.hidden = next.ending !== "fade";
      if (outputs.preview) outputs.preview.hidden = next.ending === "loop";
      const text = describe(next);
      if (outputs.summary && outputs.summary.textContent !== text) outputs.summary.textContent = text;
      return next;
    }

    // Covers the picture with the finish colour. Loop tools call it last.
    function paint(context, contentSeconds) {
      const { ending, finishStart, finish } = plan();
      if (ending !== "fade" || contentSeconds <= finishStart) return;
      const amount = clamp((contentSeconds - finishStart) / Math.max(0.001, finish), 0, 1);
      context.save();
      context.setTransform(1, 0, 0, 1, 0, 0);
      context.globalCompositeOperation = "source-over";
      context.globalAlpha = amount * amount * (3 - 2 * amount);
      context.fillStyle = controls.finishColor.value;
      context.fillRect(0, 0, context.canvas.width, context.canvas.height);
      context.restore();
    }

    function values() {
      const saved = {};
      CONTROL_IDS.forEach((id) => { if (controls[id]) saved[id] = controls[id].value; });
      if (legacyTotal !== null) saved.legacyTotal = legacyTotal;
      return saved;
    }

    // Returns false for settings saved before the finish controls existed.
    function restore(settings, oldTotal = null) {
      const saved = settings?.finish;
      if (saved && typeof saved === "object") {
        CONTROL_IDS.forEach((id) => { if (controls[id]) MotionStorage.restoreControl(controls[id], saved[id]); });
        if (Number.isFinite(saved.legacyTotal)) legacyTotal = saved.legacyTotal;
        return true;
      }
      if (settings && oldTotal !== null && Number.isFinite(Number(oldTotal))) legacyTotal = Number(oldTotal);
      return false;
    }

    function handleChange() {
      options.onChange();
      const next = plan();
      if (next.ending !== "loop") options.seek(next.finishStart, false);
    }
    Object.values(controls).forEach((control) => {
      control?.addEventListener(control.tagName === "SELECT" ? "change" : "input", handleChange);
    });
    outputs.preview?.addEventListener("click", () => options.seek(plan().finishStart, true));

    return {
      update,
      contentAt,
      paint,
      values,
      restore,
      mode: () => controls.finishMode?.value,
      duration: () => number("finishDuration", 0),
      total: () => plan().total,
      // Content time at which a slowing loop comes to rest.
      landing: () => { const { finishStart, distance = 0 } = plan(); return finishStart + distance; },
      // Content time at which a slowing loop comes to rest.
      landing: () => { const { finishStart, distance = 0 } = plan(); return finishStart + distance; },
      end: () => Math.max(0.001, plan().end),
      // Uses the plan measured by the last update, so drawing many pieces does not
      // rank all of them again for each one.
      delay: (rank) => (current?.delay ? current : plan()).delay?.(rank) ?? 0,
      isLoop: () => plan().ending === "loop",
      isSlowing: () => plan().ending === "slow",
      plan,
    };
  }

  window.MotionFinish = { createFinish };
})();
