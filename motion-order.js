"use strict";

// The part-moving tools each shipped a fixed menu of orders — reading, reverse,
// random — with no way to say "this piece first, then that one". Panel Reveal
// grew a hand rolled picker for exactly that; this is the shared version behind
// the "指定" mode in every tool that moves pieces around.
(function exposeMotionOrder() {
  function createOrderPicker(options) {
    const grid = options.grid || null;
    const countLabel = options.countLabel || null;
    const editor = options.editor || null;
    let items = [];
    let order = [];

    function sanitize() {
      // Settings are restored before the first items exist; keep that order.
      if (!items.length) return;
      const valid = new Set(items.map((item) => item.id));
      const seen = new Set();
      order = order.filter((id) => {
        if (!valid.has(id) || seen.has(id)) return false;
        seen.add(id);
        return true;
      });
    }

    // Picked ids lead in click order and everything else keeps its natural order
    // behind them, so even a partial selection yields a complete ranking.
    function ranks() {
      sanitize();
      const result = new Map(order.map((id, rank) => [id, rank]));
      let next = order.length;
      items.forEach((item) => {
        if (!result.has(item.id)) {
          result.set(item.id, next);
          next += 1;
        }
      });
      return result;
    }

    function refresh() {
      sanitize();
      // Drawings are costly, and the tools set items on every rebuild.
      if (grid && !editor?.hidden) {
        const focused = [...grid.children].indexOf(document.activeElement);
        grid.replaceChildren();
        items.forEach((item, index) => {
          const button = document.createElement("button");
          button.type = "button";
          const rank = order.indexOf(item.id);
          button.classList.toggle("is-assigned", rank >= 0);
          button.setAttribute("aria-label", `${item.label ?? index + 1} を順番に指定`);
          button.setAttribute("aria-pressed", String(rank >= 0));
          // An item that can draw itself shows its picture instead of a number.
          const label = item.draw ? item.draw() : document.createElement("span");
          if (item.draw) button.classList.add("has-drawing");
          else label.textContent = String(item.label ?? index + 1);
          if (item.color) button.style.setProperty("--order-swatch", item.color);
          const badge = document.createElement("small");
          if (item.draw) badge.textContent = rank >= 0 ? String(rank + 1) : "";
          else badge.textContent = rank >= 0 ? `${rank + 1}番` : String(index + 1);
          button.append(label, badge);
          button.addEventListener("click", () => {
            const current = order.indexOf(item.id);
            if (current >= 0) order.splice(current, 1);
            else order.push(item.id);
            refresh();
            options.onChange?.();
          });
          grid.append(button);
        });
        if (focused >= 0) grid.children[focused]?.focus({ preventScroll: true });
      }
      if (countLabel) countLabel.value = `${order.length} / ${items.length}`;
    }

    return {
      setItems(next) {
        items = [...next];
        refresh();
      },
      getOrder() {
        sanitize();
        return [...order];
      },
      setOrder(next) {
        order = Array.isArray(next) ? [...next] : [];
        refresh();
      },
      ranks,
      refresh,
      selectAll() {
        order = items.map((item) => item.id);
        refresh();
        options.onChange?.();
      },
      clear() {
        order = [];
        refresh();
        options.onChange?.();
      },
      setVisible(visible) {
        if (!editor || editor.hidden === !visible) return;
        editor.hidden = !visible;
        refresh();
      },
    };
  }

  window.MotionOrder = { createOrderPicker };
})();
