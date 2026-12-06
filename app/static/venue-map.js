"use strict";

const VenueMap = (() => {
  function point(rect, event) {
    const clamp = (value) => Math.min(1, Math.max(0, value));
    return { x: clamp((event.clientX - rect.left) / rect.width), y: clamp((event.clientY - rect.top) / rect.height) };
  }

  function place(marker, { x, y }) {
    marker.style.left = `${x * 100}%`;
    marker.style.top = `${y * 100}%`;
  }

  function hit(tables, rect, event, radius) {
    const clicked = point(rect, event);
    let best;
    let distance = radius * rect.width;
    for (const table of tables) {
      for (const seat of table.seats) {
        const next = Math.hypot((seat.x - clicked.x) * rect.width, (seat.y - clicked.y) * rect.height);
        if (next <= distance) {
          best = { table, seat };
          distance = next;
        }
      }
    }
    return best;
  }

  function zoom(canvas, controls) {
    let scale = 1;
    const zoomOut = controls.querySelector('[data-zoom="out"]');
    const zoomIn = controls.querySelector('[data-zoom="in"]');
    function render() {
      canvas.style.setProperty("--map-scale", scale);
      zoomOut.disabled = scale <= 1;
      zoomIn.disabled = scale >= 3;
    }
    function change(delta) {
      const viewport = canvas.parentElement;
      const x = (viewport.scrollLeft + viewport.clientWidth / 2) / canvas.offsetWidth;
      const y = (viewport.scrollTop + viewport.clientHeight / 2) / canvas.offsetHeight;
      scale = Math.min(3, Math.max(1, scale + delta));
      render();
      viewport.scrollLeft = x * canvas.offsetWidth - viewport.clientWidth / 2;
      viewport.scrollTop = y * canvas.offsetHeight - viewport.clientHeight / 2;
    }
    zoomOut.addEventListener("click", () => change(-0.25));
    zoomIn.addEventListener("click", () => change(0.25));
    render();
  }

  function setRadius(canvas, radius) {
    canvas.style.setProperty("--seat-diameter", `${radius * 200}%`);
  }

  return { point, place, hit, zoom, setRadius };
})();
