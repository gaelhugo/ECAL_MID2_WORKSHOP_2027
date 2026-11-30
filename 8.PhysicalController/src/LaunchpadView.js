import LaunchpadConfig, {
  LAUNCHPAD_COLORS,
  PLAY_ALL_CC_CODE,
  SCENE_LABELS,
  SCENE_ROW_COLORS,
  TOP_BUTTONS,
  colorIdToFirebaseId,
  hexToLaunchpadRgb,
} from "./LaunchpadConfig.js";
import LaunchpadControl from "./LaunchpadControl.js";

export {
  LAUNCHPAD_COLORS,
  PLAY_ALL_CC_CODE,
  SCENE_ROW_COLORS,
  colorIdToFirebaseId,
  hexToLaunchpadRgb,
};

// Construit la grille 9×9 du Launchpad MK2 et coordonne ses instances LaunchpadControl.
export default class LaunchpadView extends EventTarget {
  constructor(container, layout = "session") {
    super();
    this.container = container;
    this.layout = layout;
    this.controls = [];
    this.controlByKey = new Map();
    this.pressedPointers = new Map();

    this.onPointerUpGlobal = this.handleGlobalPointerUp.bind(this);
    window.addEventListener("pointerup", this.onPointerUpGlobal);
    window.addEventListener("pointercancel", this.onPointerUpGlobal);

    this.renderGrid();
  }

  setLayout(layout) {
    if (this.layout === layout) return;

    const preservedBySession = new Map();
    for (const control of this.controls) {
      if ((control.active || control.presetColor) && control.sessionCode != null) {
        preservedBySession.set(control.sessionCode, control.toSnapshot());
      }
    }

    this.layout = layout;
    this.renderGrid();

    for (const control of this.controls) {
      const saved = preservedBySession.get(control.sessionCode);
      if (saved) {
        control.applySnapshot(saved);
      }
    }
  }

  computePadNote(visualRow, col) {
    return LaunchpadConfig.computePadNote(this.layout, visualRow, col);
  }

  computeSceneNote(visualRow) {
    return LaunchpadConfig.computeSceneNote(this.layout, visualRow);
  }

  keyFor(kind, code) {
    return `${kind}:${code}`;
  }

  renderGrid() {
    this.controls = [];
    this.controlByKey.clear();

    const fragment = document.createDocumentFragment();

    // Rangée supérieure : 8 boutons ronds CC (104–111) + voyant d'angle Novation.
    for (const top of TOP_BUTTONS) {
      const control = this.registerControl({
        kind: "cc",
        shape: "round",
        roleLabel: "top",
        code: top.code,
        sessionCode: top.code,
        title: `${top.name} (CC ${top.code})`,
        primaryText: top.symbol,
        secondaryText: `CC ${top.code}`,
        caption: top.caption ?? `${top.name} (CC ${top.code})`,
      });
      fragment.appendChild(control.element);
    }

    const cornerLed = document.createElement("div");
    cornerLed.className = "launchpad-corner-led";
    cornerLed.title = "Voyant d'état Launchpad MK2 13";
    const cornerCore = document.createElement("span");
    cornerCore.className = "corner-led-core";
    cornerLed.appendChild(cornerCore);
    this.cornerLedElement = cornerLed;
    fragment.appendChild(cornerLed);

    // 8 rangées du haut (8) vers le bas (1) : 8 pads carrés + 1 bouton rond Scene Launch.
    for (let visualRow = 8; visualRow >= 1; visualRow--) {
      for (let col = 1; col <= 8; col++) {
        const note = this.computePadNote(visualRow, col);
        const control = this.registerControl({
          kind: "note",
          shape: "square",
          roleLabel: "pad",
          code: note,
          sessionCode: visualRow * 10 + col,
          row: visualRow,
          col,
          title: `Pad (${visualRow}, ${col}) — Note ${note}`,
          primaryText: String(note),
          secondaryText: `${visualRow},${col}`,
        });
        fragment.appendChild(control.element);
      }

      const sceneName = SCENE_LABELS[8 - visualRow];
      const sceneNote = this.computeSceneNote(visualRow);
      const sceneControl = this.registerControl({
        kind: "note",
        shape: "round",
        roleLabel: "scene",
        code: sceneNote,
        sessionCode: visualRow * 10 + 9,
        row: visualRow,
        col: 9,
        title: `${sceneName} — Note ${sceneNote}`,
        primaryText: "►",
        secondaryText: String(sceneNote),
        caption: sceneName,
      });
      fragment.appendChild(sceneControl.element);
    }

    this.container.replaceChildren(fragment);
  }

  registerControl(config) {
    const control = new LaunchpadControl(config, {
      onPointerDown: (item, pointerId) => {
        this.pressedPointers.set(pointerId, item.key);
        this.emitPadPointer(item, "down");
      },
      onKeyPhase: (item, phase) => {
        this.emitPadPointer(item, phase);
      },
    });
    this.controls.push(control);
    this.controlByKey.set(control.key, control);
    return control;
  }

  emitPadPointer(control, phase) {
    this.dispatchEvent(
      new CustomEvent("pad-pointer", {
        detail: { control, phase },
      }),
    );
  }

  handleGlobalPointerUp(event) {
    const key = this.pressedPointers.get(event.pointerId);
    if (!key) return;
    this.pressedPointers.delete(event.pointerId);
    const control = this.controlByKey.get(key);
    if (control) {
      this.emitPadPointer(control, "up");
    }
  }

  getControl(kind, code) {
    return this.controlByKey.get(this.keyFor(kind, code)) ?? null;
  }

  getControlBySessionCode(sessionCode) {
    return (
      this.controls.find((control) => control.sessionCode === sessionCode) ??
      null
    );
  }

  setPresetColor(kind, code, colorPreset = null) {
    return this.getControl(kind, code)?.setPresetColor(colorPreset) ?? null;
  }

  setControlState(kind, code, state) {
    return this.getControl(kind, code)?.setState(state) ?? null;
  }

  setControlBlinkPhase(kind, code, phaseOn) {
    return this.getControl(kind, code)?.setBlinkPhase(phaseOn) ?? null;
  }

  pulseControl(kind, code) {
    this.getControl(kind, code)?.pulse();
  }

  setCornerColor(hex, connected = false) {
    if (!this.cornerLedElement) return;
    this.cornerLedElement.classList.toggle("is-connected", connected);
    if (hex) {
      this.cornerLedElement.style.setProperty("--corner-color", hex);
    }
  }

  clearAll({ clearPresets = false, preserveScenePresets = false } = {}) {
    for (const control of this.controls) {
      const isSceneRowIndicator =
        preserveScenePresets &&
        control.roleLabel === "scene" &&
        control.row >= 2 &&
        control.row <= 7;
      control.reset({ clearPreset: clearPresets && !isSceneRowIndicator });
    }
  }

  getActiveControls() {
    return this.controls.filter(
      (control) =>
        control.active &&
        !(control.kind === "cc" && control.code === PLAY_ALL_CC_CODE),
    );
  }

  getBlinkingControls() {
    return this.controls.filter((control) => control.blinking);
  }

  getPresetControls() {
    return this.controls.filter((control) => Boolean(control.presetColor));
  }

  dispose() {
    window.removeEventListener("pointerup", this.onPointerUpGlobal);
    window.removeEventListener("pointercancel", this.onPointerUpGlobal);
    this.container.replaceChildren();
  }
}
