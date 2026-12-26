(() => {
  "use strict";

  // A clip has two parts: the middle, which is the tool's own motion, and an
  // optional finish of exactly `#finishLength` seconds joined on behind it. Nothing
  // set for the finish may change the middle. With the finish off the clip is the
  // middle alone, and motion that keeps going then joins itself as a loop.
  // A middle that joins itself can be played several times over (`#loopCount`).
  // Tools keep drawing in their own seconds ("content time"); this module owns
  // the finish controls and turns seconds of the clip into content time.
  const CONTROL_IDS = ["finishOn", "loopCount", "finishStyle", "finishMode", "finishAt", "finishSpeed", "finishEnding", "finishDuration", "finishColor", "finishLength"];
  const MIN_TOTAL = 0.5;
  const RAMP_SECONDS = 0.4;
  const EXPORT_FPS = 60;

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

  // The gentlest speed that still brings `length` of content home in `available`.
  function speedToFit(length, available, ramp) {
    let low = 1;
    let high = 2;
    while (warpedLength(length, high, ramp) > available && high < 1e6) high *= 2;
    for (let step = 0; step < 40; step += 1) {
      const middle = (low + high) / 2;
      if (warpedLength(length, middle, ramp) > available) low = middle;
      else high = middle;
    }
    return high;
  }

  // Braking from steady motion to a standstill, all measured in seconds of that
  // steady motion: `local` seconds in, how much of `distance` has been covered.
  // It leaves at exactly the speed the motion already had.
  function brake(local, distance, time) {
    if (time <= 0) return distance;
    const u = clamp(local / time, 0, 1);
    return time * u * (1 - u) ** 2 + distance * u * u * (3 - 2 * u);
  }

  // Where to come to rest when that is only right at `first`, and again every
  // `period`. Nearer than a third of the braking time would mean turning back.
  function brakeDistance(first, period, time) {
    return first + Math.max(0, Math.ceil((time / 3 - first) / period - 1e-6)) * period;
  }

  // Long enough for the next right place to come up without rushing to it.
  const brakeTime = (period, max = 2) => clamp(period * 1.5, Math.min(1.1, max), max);

  // `#finishAt` belongs to the middle: how far it takes the content. Whatever is
  // still missing from there is brought to its last state by the finish.
  // One of these describes the content:
  //   getPieces() -> { ranks, interval, moveTime }  things that land one by one
  //   getLoop()   -> { length, landing?, period?, framed? }  a seamless loop; if it may only
  //                  rest in certain places, the seconds from its end to the first
  //                  of them and from each to the next. framed: it leaves out the
  //                  repeated last frame itself, through MotionPattern.loopPhase
  //   getPlan()   -> { end, finishStart?, continues?, loops?, idle? }  anything else.
  //                  loops: the middle joins itself. idle: there is nothing to finish
  // getPlan may return null to fall back to getLoop.
  function createFinish(options) {
    const controls = {};
    CONTROL_IDS.forEach((id) => { controls[id] = document.querySelector(`#${id}`); });
    const outputs = {
      at: document.querySelector("#finishAtValue"),
      speed: document.querySelector("#finishSpeedValue"),
      duration: document.querySelector("#finishDurationValue"),
      length: document.querySelector("#finishLengthValue"),
      summary: document.querySelector("#finishSummary"),
      body: document.querySelector("#finishBody"),
      rest: document.querySelector("#finishRest"),
      ending: document.querySelector("#finishEndingControl"),
      details: document.querySelector("#finishLoopDetails"),
      colorControl: document.querySelector("#finishColorControl"),
      preview: document.querySelector("#finishPreview"),
      loopCount: document.querySelector("#loopCountValue"),
      loopControl: document.querySelector("#loopCountControl"),
      timeline: document.querySelector("#timeline"),
    };
    let current = null;
    // Settings saved before the finish existed only knew one overall length.
    // What was left of it after the middle becomes the finish, once the content
    // is there to be measured.
    let legacyTotal = null;

    const number = (name, fallback) => (controls[name] ? Number(controls[name].value) : fallback);

    const share = () => number("finishAt", 100) / 100;

    function piecesPlan() {
      const { ranks, interval, moveTime } = options.getPieces();
      if (!ranks.length) return { end: 0, finishStart: 0, empty: true };
      const last = Math.max(...ranks) * interval;
      const finishStart = (last + moveTime) * share();
      const together = controls.finishStyle?.value === "together";
      return {
        end: (together ? Math.min(last, finishStart) : last) + moveTime,
        finishStart,
        delay: (rank) => (together ? Math.min(rank * interval, finishStart) : rank * interval),
      };
    }

    function loopPlan() {
      const { length, landing, period, framed } = options.getLoop();
      const ending = controls.finishEnding.value;
      const available = number("finishLength", 0);
      let finish = Math.min(number("finishDuration", 2), available);
      let distance = finish / 2;
      if (ending === "slow" && landing !== undefined) {
        distance = brakeDistance(landing, period, finish);
        // Covering more than it would have at full speed looks like a push.
        finish = Math.min(available, Math.max(finish, distance));
      }
      return { ending, end: length + finish, finishStart: length, finish, distance, continues: true, loops: true, framed };
    }

    function plan() {
      const next = options.getPieces ? piecesPlan() : { ...options.getPlan?.() ?? loopPlan() };
      next.finishStart ??= next.end * share();
      if (legacyTotal !== null && !next.empty) {
        const rest = Math.round((legacyTotal - next.finishStart) * 10) / 10;
        if (rest > 0) controls.finishLength.value = String(Math.min(90, rest));
        else controls.finishOn.checked = false;
        legacyTotal = null;
      }
      // Clips are filmed with both ends included, so a loop has to end one frame
      // short of its beginning. It is paced the same with a finish behind it.
      // `framed` loops take that frame off each round themselves, so theirs is put back.
      next.count = next.loops ? Math.max(1, number("loopCount", 1)) : 1;
      // `finishStart` is where one round of the content ends, `middle` where the
      // finish begins in the clip, after all of its rounds.
      next.middle = next.finishStart * next.count;
      const shortened = (length) => {
        const frames = Math.max(2, Math.round(length * EXPORT_FPS));
        return (frames - 1) / frames;
      };
      next.pace = next.loops ? shortened(next.middle) : 1;
      next.stretch = next.framed ? 1 / shortened(next.finishStart) : 1;
      next.leftAt = (next.finishStart - next.middle * (1 - next.pace)) * next.stretch;
      const length = Math.max(0, next.end - next.leftAt);
      next.on = controls.finishOn.checked && !next.idle;
      next.ramp = Math.max(0.001, Math.min(RAMP_SECONDS, length / 2));
      next.speed = length > 0.01 ? number("finishSpeed", 100) / 100 : 1;
      next.needed = next.finish ?? warpedLength(length, next.speed, next.ramp);
      // The finish is as long as it was set to be, so motion that would take
      // longer hurries as much as it must.
      const available = next.on ? number("finishLength", 0) : 0;
      if (next.on && next.finish === undefined && next.needed > available) {
        next.speed = speedToFit(length, available, next.ramp);
      }
      next.total = Math.max(MIN_TOTAL, next.middle + available);
      current = next;
      return next;
    }

    // Content time shown at `time` seconds into the clip.
    function contentAt(time) {
      const { on, pace, stretch, count, middle, leftAt, ending, end, finishStart, finish, speed, ramp, distance, continues } = plan();
      const local = time - middle;
      if (local <= 0 || !on) {
        const played = Math.min(time, middle) * pace;
        const round = count > 1 ? Math.min(count - 1, Math.floor(played / finishStart + 1e-9)) : 0;
        return (played - round * finishStart) * stretch;
      }
      if (ending === "fade") return leftAt + local;
      if (ending === "slow") return leftAt + brake(local, distance + finishStart - leftAt, finish);
      const content = leftAt + warped(local, speed, ramp);
      return continues ? content : Math.min(content, end);
    }

    function describe({ middle, total, speed }) {
      const text = `途中 ${seconds(middle)} ＋ 仕上げ ${seconds(total - middle)}`;
      // Otherwise the speed slider would seem to do nothing while it is overruled.
      const hurried = speed > number("finishSpeed", 100) / 100 + 0.02;
      return hurried ? `${text}（長さに合わせて速さ${Math.round(speed * 100)}%）` : text;
    }

    function update() {
      const next = plan();
      if (outputs.at) outputs.at.value = `${controls.finishAt.value}%`;
      if (outputs.speed) outputs.speed.value = `${controls.finishSpeed.value}%`;
      if (outputs.duration) outputs.duration.value = seconds(number("finishDuration", 0));
      if (outputs.length) outputs.length.value = seconds(number("finishLength", 0));
      // The switch shows what was chosen; its options go only when it is off.
      outputs.body.hidden = !controls.finishOn.checked;
      outputs.preview.hidden = !next.on;
      if (outputs.rest) outputs.rest.hidden = next.end - next.finishStart < 0.01;
      if (outputs.ending) outputs.ending.hidden = !next.ending;
      if (outputs.details) outputs.details.hidden = !next.ending;
      if (outputs.colorControl) outputs.colorControl.hidden = next.ending !== "fade";
      if (outputs.loopCount) outputs.loopCount.value = `${controls.loopCount.value} 回`;
      if (outputs.loopControl) outputs.loopControl.hidden = !next.loops;
      // The seek bar shows the finish in the colour of the tool. The knob stops half
      // its width short of either end.
      if (next.on) outputs.timeline?.style.setProperty("--finish-from", `calc(var(--knob) / 2 + (100% - var(--knob)) * ${(next.middle / next.total).toFixed(4)})`);
      else outputs.timeline?.style.removeProperty("--finish-from");
      // Read by scripts/make-previews.js, which films the motion without the rest.
      controls.finishLength.dataset.needed = String(next.needed);
      const text = next.on ? describe(next) : "";
      if (outputs.summary.textContent !== text) outputs.summary.textContent = text;
      return next;
    }

    // Covers the picture with the finish colour. Loop tools call it last.
    function paint(context, contentSeconds) {
      const { on, ending, leftAt, finish } = plan();
      if (!on || ending !== "fade" || contentSeconds <= leftAt) return;
      const amount = clamp((contentSeconds - leftAt) / Math.max(0.001, finish), 0, 1);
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
      CONTROL_IDS.forEach((id) => { if (controls[id]) saved[id] = id === "finishOn" ? controls[id].checked : controls[id].value; });
      if (legacyTotal !== null) saved.legacyTotal = legacyTotal;
      return saved;
    }

    // Returns false for settings saved before the finish controls existed.
    function restore(settings, oldTotal = null) {
      const saved = settings?.finish;
      if (saved && typeof saved === "object") {
        CONTROL_IDS.slice(1).forEach((id) => { if (controls[id]) MotionStorage.restoreControl(controls[id], saved[id]); });
        if (typeof saved.finishOn === "boolean") controls.finishOn.checked = saved.finishOn;
        else restoreWithoutSwitch(saved);
        if (Number.isFinite(saved.legacyTotal)) legacyTotal = saved.legacyTotal;
        return true;
      }
      if (settings && oldTotal !== null && Number.isFinite(Number(oldTotal))) legacyTotal = Number(oldTotal);
      else if (settings) controls.finishOn.checked = false;
      return false;
    }

    // The finish used to be always there: "loop" was one of its endings, a length
    // of zero meant as long as it takes, and it cut the middle short at 70 percent
    // unless told otherwise.
    function restoreWithoutSwitch(saved) {
      if (controls.finishAt) {
        const old = Number(saved.finishAt ?? (saved.finishShare === undefined ? 70 : 100 - saved.finishShare));
        controls.finishAt.value = old === 70 ? "100" : String(old);
      }
      const length = Number(saved.finishLength) || 0;
      if (saved.finishEnding) {
        controls.finishOn.checked = saved.finishEnding !== "loop";
        controls.finishLength.value = String(Math.max(length, Number(saved.finishDuration) || 0) || controls.finishLength.defaultValue);
      } else if (!length) {
        controls.finishLength.value = controls.finishLength.defaultValue;
        controls.finishOn.checked = !controls.finishAt || controls.finishAt.value !== "100";
      }
    }

    function handleChange(event) {
      options.onChange();
      const next = plan();
      if (event.target === controls.loopCount) {
        options.seek(0, false);
        return;
      }
      options.seek(next.on ? next.middle : 0, false);
    }
    Object.values(controls).forEach((control) => {
      control?.addEventListener(control.tagName === "SELECT" || control.type === "checkbox" ? "change" : "input", handleChange);
    });
    outputs.preview.addEventListener("click", () => options.seek(plan().middle, true));

    return {
      update,
      contentAt,
      paint,
      values,
      restore,
      mode: () => controls.finishMode?.value,
      duration: () => number("finishDuration", 0),
      total: () => plan().total,
      end: () => Math.max(0.001, plan().end),
      // Uses the plan measured by the last update, so drawing many pieces does not
      // rank all of them again for each one.
      delay: (rank) => (current?.delay ? current : plan()).delay?.(rank) ?? 0,
      // Whether the clip, as it is set up now, runs on into its own beginning.
      isLoop: () => { const { on, loops } = plan(); return !on && Boolean(loops); },
    };
  }

  window.MotionFinish = { createFinish, brake, brakeDistance, brakeTime };
})();
