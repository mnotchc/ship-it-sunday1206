"use strict";

class VenueEditor {
  constructor(root, report, onChange) {
    const get = (id) => root.querySelector(`#editor-${id}`);
    this.root = root;
    this.report = report;
    this.onChange = onChange;
    this.occupied = new Set();
    this.canvas = get("canvas");
    this.markers = get("markers");
    this.connectionLayer = get("connections");
    this.connections = [];
    this.additions = [];
    this.image = get("image");
    this.undoButton = get("undo");
    this.fileInput = get("file");
    this.tablePicker = get("table");
    this.seatPicker = get("seat");
    this.radiusInput = get("radius");
    this.radiusValue = get("radius-value");
    this.reserved = get("reserved");
    this.hint = get("hint");
    this.modeButtons = { table: get("add-table"), seat: get("add-seat"), drag: get("drag"), remove: get("remove") };

    for (const [mode, button] of Object.entries(this.modeButtons)) {
      button.addEventListener("click", () => this.setMode(mode));
    }
    this.fileInput.addEventListener("change", () => this.chooseImage());
    this.image.addEventListener("load", () => this.positionConnections());
    this.undoButton.addEventListener("click", () => this.undoAddition());
    root.addEventListener("keydown", (event) => {
      if ((!event.ctrlKey && !event.metaKey) || event.shiftKey || event.altKey || event.key.toLowerCase() !== "z"
          || event.target.closest('input, textarea, [contenteditable="true"]') || !this.additions.length) return;
      event.preventDefault();
      if (!event.repeat) this.undoAddition();
    });
    this.tablePicker.addEventListener("change", () => this.select(this.tablePicker.value));
    this.seatPicker.addEventListener("change", () => this.select(this.tableId, Number(this.seatPicker.value) || null));
    this.radiusInput.addEventListener("input", () => this.setRadius(Number(this.radiusInput.value) / 100));
    this.radiusInput.addEventListener("change", () => this.onChange());
    this.reserved.addEventListener("change", () => {
      const seat = this.currentSeat();
      if (seat) seat.blocked = this.reserved.checked;
      this.render();
      this.onChange();
    });
    this.canvas.addEventListener("click", (event) => this.click(event));
    this.canvas.addEventListener("pointerdown", (event) => this.beginDrag(event));
    this.canvas.addEventListener("pointermove", (event) => this.moveDrag(event));
    this.canvas.addEventListener("lostpointercapture", () => {
      const drag = this.drag;
      this.drag = null;
      if (drag && (drag.target.x !== drag.startX || drag.target.y !== drag.startY)) this.onChange();
    });
    VenueMap.zoom(this.canvas, get("zoom"));
  }

  configure(settings) {
    this.tables = structuredClone(settings.tables);
    this.additions = [];
    this.tableId = this.tables.some((table) => table.id === this.tableId) ? this.tableId : this.tables[0]?.id ?? "";
    this.seatNumber = null;
    this.fileInput.value = "";
    this.imageFile = null;
    this.loadingImage = false;
    this.replaceImage(settings.image_url);
    this.setRadius(settings.radius);
    this.mode ??= "drag";
    this.render();
  }

  replaceImage(url) {
    const previous = this.image.getAttribute("src");
    if (previous === url) return;
    this.image.src = url;
    if (previous?.startsWith("blob:")) URL.revokeObjectURL(previous);
  }

  async chooseImage() {
    const file = this.fileInput.files[0];
    if (!file) return;
    if (file.type !== "image/png" || file.size > 5 * 1024 * 1024) {
      this.fileInput.value = "";
      this.report("请选择 5 MB 以内的 PNG 底图。", true);
      return;
    }
    this.loadingImage = true;
    const preview = URL.createObjectURL(file);
    const probe = new Image();
    probe.src = preview;
    try {
      await probe.decode();
      if (this.fileInput.files[0] !== file) {
        URL.revokeObjectURL(preview);
        return;
      }
      if (probe.naturalWidth > 6000 || probe.naturalHeight > 6000) throw new Error();
      this.imageFile = file;
      this.replaceImage(preview);
      this.loadingImage = false;
      this.onChange();
    } catch {
      URL.revokeObjectURL(preview);
      if (this.fileInput.files[0] === file) this.report("无法读取底图，请选择宽高均不超过 6000 像素的有效 PNG。", true);
    } finally {
      if (this.fileInput.files[0] === file || !this.fileInput.files.length) this.loadingImage = false;
    }
  }

  async values() {
    if (this.loadingImage) throw new Error("底图还在加载，请稍后保存。");
    const values = { radius: this.radius, tables: structuredClone(this.tables) };
    const file = this.imageFile;
    if (file) {
      values.image = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result.split(",", 2)[1]);
        reader.onerror = () => reject(new Error("无法读取底图，请重新选择。"));
        reader.readAsDataURL(file);
      });
    }
    return { values, file };
  }

  imageSaved(file, url) {
    if (file && file === this.imageFile) {
      this.imageFile = null;
      if (!this.loadingImage) this.fileInput.value = "";
      this.replaceImage(url);
    }
  }

  showReservations(participants) {
    this.occupied = new Set(participants.map((person) => person.seat_id).filter(Boolean));
    this.updateControls();
  }

  currentTable() { return this.tables.find((table) => table.id === this.tableId); }

  currentSeat() { return this.currentTable()?.seats.find((seat) => seat.number === this.seatNumber); }

  select(table, seat = null) {
    this.tableId = table;
    this.seatNumber = seat;
    this.updateControls();
  }

  setMode(mode) {
    this.mode = mode;
    this.updateControls();
  }

  setRadius(radius) {
    this.radius = radius;
    const value = (radius * 100).toFixed(1);
    this.radiusValue.textContent = `${value}% 底图宽度`;
    this.radiusInput.value = value;
    VenueMap.setRadius(this.canvas, radius);
  }

  updateControls() {
    const table = this.currentTable();
    const seat = this.currentSeat();
    this.tablePicker.replaceChildren(...this.tables.map((item) => new Option(`${item.number} 桌`, item.id)));
    if (!this.tables.length) this.tablePicker.add(new Option("请先添加桌号", ""));
    this.tablePicker.value = table?.id ?? "";
    this.seatPicker.replaceChildren(new Option("请选择座位", ""),
      ...(table?.seats ?? []).map((item) => new Option(`${item.number} 号座`, item.number)));
    this.seatPicker.value = seat?.number ?? "";
    this.reserved.checked = seat?.blocked ?? false;
    this.reserved.disabled = !seat || this.occupied.has(`${this.tableId}-${seat.number}`);
    this.modeButtons.remove.disabled = this.modeButtons.seat.disabled = !table;
    this.undoButton.disabled = !this.additions.length;
    this.canvas.dataset.mode = this.mode;
    for (const [mode, button] of Object.entries(this.modeButtons)) button.setAttribute("aria-pressed", String(mode === this.mode));
    this.hint.textContent = this.mode === "table" ? "点击底图放置桌号。" : this.mode === "seat" && table
      ? `点击底图为 ${table.number} 桌连续添加座位，座号自动递增。`
      : this.mode === "remove" ? "点椅子移除座位，点桌号移除整桌。已有预约时请先释放。" : "拖动桌号或座位调整位置。";
    for (const marker of this.markers.children) {
      const selected = marker.dataset.table === this.tableId;
      marker.classList.toggle("active", selected && (!marker.dataset.seat || Number(marker.dataset.seat) === this.seatNumber));
      if (marker.dataset.seat && !marker.classList.contains("blocked")) {
        const occupied = this.occupied.has(`${marker.dataset.table}-${marker.dataset.seat}`);
        marker.classList.toggle("occupied", occupied);
        marker.classList.toggle("free", !occupied);
      }
    }
    for (const { table: linkedTable, line } of this.connections) {
      line.classList.toggle("active", linkedTable.id === this.tableId);
    }
  }

  marker(table, seat) {
    const marker = document.createElement("button");
    marker.type = "button";
    marker.className = seat ? `map-marker seat map-seat ${seat.blocked ? "blocked" : "free"}` : "map-marker map-table";
    marker.dataset.table = table.id;
    if (seat) marker.dataset.seat = seat.number;
    marker.textContent = seat ? seat.number : String(table.number).padStart(2, "0");
    marker.title = seat ? `${table.number} 桌 ${seat.number} 号座` : `${table.number} 桌`;
    marker.setAttribute("aria-label", marker.title);
    VenueMap.place(marker, seat ?? table);
    return marker;
  }

  render() {
    this.connections = this.tables.flatMap((table) => table.seats.map((seat) => {
      const line = document.createElement("span");
      line.className = "seat-connection";
      return { table, seat, line };
    }));
    this.connectionLayer.replaceChildren(...this.connections.map(({ line }) => line));
    this.markers.replaceChildren(...this.tables.flatMap((table) => [this.marker(table),
      ...table.seats.map((seat) => this.marker(table, seat))]));
    this.updateControls();
    this.positionConnections();
  }

  positionConnections(target) {
    if (!this.image.naturalWidth) return;
    const ratio = this.image.naturalHeight / this.image.naturalWidth;
    for (const { table, seat, line } of this.connections) {
      if (target && target !== table && target !== seat) continue;
      const dx = seat.x - table.x;
      const dy = (seat.y - table.y) * ratio;
      VenueMap.place(line, table);
      line.style.width = `${Math.hypot(dx, dy) * 100}%`;
      line.style.transform = `translateY(-50%) rotate(${Math.atan2(dy, dx)}rad)`;
    }
  }

  click(event) {
    if (!this.image.naturalWidth) return;
    const marker = event.target.closest("button[data-table]");
    if (marker) {
      if (this.mode === "remove") return this.remove(marker.dataset.table, Number(marker.dataset.seat) || null);
      this.select(marker.dataset.table, Number(marker.dataset.seat) || null);
      return;
    }
    if (this.mode !== "table" && this.mode !== "seat") return;
    const point = VenueMap.point(this.image.getBoundingClientRect(), event);
    if (this.mode === "table") {
      let number = Math.max(0, ...this.tables.map((table) => table.number)) + 1;
      while (this.tables.some((table) => table.id === `T${number}`)) number++;
      const id = `T${number}`;
      this.tables.push({ ...point, id, number, seats: [] });
      this.mode = "seat";
      this.tableId = id;
      this.seatNumber = null;
    } else {
      const table = this.currentTable();
      if (!table) return;
      const number = Math.max(0, ...table.seats.map((seat) => seat.number)) + 1;
      const seat = { ...point, number, blocked: false };
      table.seats.push(seat);
      this.additions.push({ table, seat });
      this.seatNumber = number;
    }
    this.render();
    this.canvas.focus({ preventScroll: true });
    this.onChange();
  }

  undoAddition() {
    const added = this.additions.at(-1);
    if (!added) return;
    this.remove(added.table.id, added.seat.number, true);
    this.canvas.focus({ preventScroll: true });
  }

  remove(tableId, seatNumber, keepCurrentTable = false) {
    const table = this.tables.find((item) => item.id === tableId);
    const affected = seatNumber ? [seatNumber] : table.seats.map((seat) => seat.number);
    if (affected.some((number) => this.occupied.has(`${tableId}-${number}`))) {
      this.report("需要先释放相关预约，才能移除座位或桌子。", true);
      return;
    }
    this.additions = this.additions.filter((added) => added.table !== table || !affected.includes(added.seat.number));
    if (seatNumber) {
      table.seats = table.seats.filter((seat) => seat.number !== seatNumber);
      if (!keepCurrentTable || this.tableId === tableId) this.select(tableId);
    } else {
      this.tables = this.tables.filter((item) => item !== table);
      if (this.tableId === tableId) this.select(this.tables[0]?.id ?? "");
    }
    this.render();
    this.onChange();
  }

  beginDrag(event) {
    if (this.mode !== "drag" || event.button !== 0) return;
    const marker = event.target.closest("button[data-table]");
    if (!marker) return;
    const table = this.tables.find((item) => item.id === marker.dataset.table);
    const seat = table.seats.find((item) => item.number === Number(marker.dataset.seat));
    const target = seat ?? table;
    const origin = VenueMap.point(this.image.getBoundingClientRect(), event);
    this.select(table.id, seat?.number ?? null);
    this.drag = { marker, target, pointer: event.pointerId, startX: target.x, startY: target.y,
      dx: target.x - origin.x, dy: target.y - origin.y };
    this.canvas.setPointerCapture(event.pointerId);
  }

  moveDrag(event) {
    if (this.drag?.pointer !== event.pointerId) return;
    const { marker, target, dx, dy } = this.drag;
    const point = VenueMap.point(this.image.getBoundingClientRect(), event);
    target.x = Math.min(1, Math.max(0, point.x + dx));
    target.y = Math.min(1, Math.max(0, point.y + dy));
    VenueMap.place(marker, target);
    this.positionConnections(target);
  }
}
