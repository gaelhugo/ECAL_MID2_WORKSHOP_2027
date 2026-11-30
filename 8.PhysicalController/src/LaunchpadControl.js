import { hexToLaunchpadRgb } from "./LaunchpadConfig.js";

// Représente un bouton individuel (pad carré, bouton de scène ou bouton supérieur CC)
// sur la grille 9×9 du Launchpad MK2 et gère son élément DOM ainsi que son état lumineux.
export default class LaunchpadControl {
  constructor(config, { onPointerDown, onKeyPhase } = {}) {
    Object.assign(this, config);
    this.key = `${config.kind}:${config.code}`;
    this.presetColor = null;
    this.active = false;
    this.blinking = false;
    this.blinkPhaseOn = true;
    this.blinkStartedAt = null;
    this.colorHex = null;
    this.velocity = 0;
    this.rgb = [0, 0, 0];

    this.element = this.createButtonElement({ onPointerDown, onKeyPhase });
  }

  createButtonElement({ onPointerDown, onKeyPhase }) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = `lp-control lp-${this.shape} lp-role-${this.roleLabel}`;
    button.title = this.title;
    button.setAttribute("aria-label", this.title);
    button.setAttribute("aria-pressed", "false");

    const mainSpan = document.createElement("span");
    mainSpan.className = "lp-primary";
    mainSpan.textContent = this.primaryText;

    const subSpan = document.createElement("span");
    subSpan.className = "lp-secondary";
    subSpan.textContent = this.secondaryText;

    button.append(mainSpan, subSpan);

    button.addEventListener("pointerdown", (event) => {
      if (event.pointerType === "mouse" && event.button !== 0) return;
      event.preventDefault();
      onPointerDown?.(this, event.pointerId);
    });

    button.addEventListener("keydown", (event) => {
      if ((event.key === "Enter" || event.key === " ") && !event.repeat) {
        event.preventDefault();
        onKeyPhase?.(this, "down");
      }
    });

    button.addEventListener("keyup", (event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        onKeyPhase?.(this, "up");
      }
    });

    return button;
  }

  // Assigne ou efface la couleur pré-enregistrée de ce bouton (Edit Mode).
  setPresetColor(colorPreset = null) {
    this.presetColor = colorPreset
      ? {
          id: colorPreset.id,
          label: colorPreset.label,
          velocity: colorPreset.velocity,
          hex: colorPreset.hex,
          rgb: [...colorPreset.rgb],
        }
      : null;

    return this.setState({
      active: this.active,
      blinking: this.blinking,
      blinkPhaseOn: this.blinkPhaseOn,
      colorHex: this.presetColor?.hex ?? this.colorHex,
      velocity: this.presetColor?.velocity ?? this.velocity,
      rgb: this.presetColor?.rgb ?? this.rgb,
    });
  }

  // Met à jour l'état visuel et les propriétés lumineuses de ce bouton.
  setState({
    active,
    blinking = false,
    blinkPhaseOn = true,
    colorHex = "#e88b35",
    velocity = 0,
    rgb = null,
  }) {
    this.active = Boolean(active);
    this.blinking = Boolean(blinking);
    this.blinkPhaseOn = this.blinking ? Boolean(blinkPhaseOn) : true;

    const preset = this.presetColor;
    const isLit = Boolean(preset) || this.active;
    const effectiveHex = preset ? preset.hex : this.active ? colorHex : null;
    const effectiveVelocity = preset
      ? preset.velocity
      : this.active
        ? velocity
        : 0;
    const effectiveRgb = preset
      ? [...preset.rgb]
      : this.active
        ? rgb ?? hexToLaunchpadRgb(colorHex)
        : [0, 0, 0];

    this.velocity = isLit ? effectiveVelocity : 0;
    this.colorHex = isLit ? effectiveHex : null;
    this.rgb = isLit ? effectiveRgb : [0, 0, 0];

    this.element.classList.toggle("is-lit", isLit);
    this.element.classList.toggle("has-preset", Boolean(preset));
    this.element.classList.toggle("is-blinking", this.blinking);
    this.element.classList.toggle(
      "is-blink-off",
      this.blinking && !this.blinkPhaseOn,
    );
    this.element.setAttribute("aria-pressed", String(this.active));

    if (isLit && effectiveHex) {
      this.element.style.setProperty("--pad-color", effectiveHex);
    } else {
      this.element.style.removeProperty("--pad-color");
    }

    return this;
  }

  // Bascule la phase visuelle (allumé / éteint) en cours de clignotement.
  setBlinkPhase(phaseOn) {
    this.blinkPhaseOn = Boolean(phaseOn);
    this.element.classList.toggle(
      "is-blink-off",
      this.blinking && !this.blinkPhaseOn,
    );
    return this;
  }

  pulse() {
    this.element.classList.remove("is-pulsing");
    void this.element.offsetWidth;
    this.element.classList.add("is-pulsing");
  }

  // Réinitialise l'état actif/clignotant (et optionnellement la couleur pré-assignée).
  reset({ clearPreset = false } = {}) {
    if (clearPreset) {
      this.presetColor = null;
    }
    this.active = false;
    this.blinking = false;
    this.blinkPhaseOn = true;
    this.blinkStartedAt = null;

    if (this.presetColor) {
      this.velocity = this.presetColor.velocity;
      this.colorHex = this.presetColor.hex;
      this.rgb = [...this.presetColor.rgb];
      this.element.classList.add("is-lit", "has-preset");
      this.element.classList.remove("is-blinking", "is-blink-off", "is-pulsing");
      this.element.setAttribute("aria-pressed", "false");
      this.element.style.setProperty("--pad-color", this.presetColor.hex);
    } else {
      this.velocity = 0;
      this.colorHex = null;
      this.rgb = [0, 0, 0];
      this.element.classList.remove(
        "is-lit",
        "has-preset",
        "is-blinking",
        "is-blink-off",
        "is-pulsing",
      );
      this.element.setAttribute("aria-pressed", "false");
      this.element.style.removeProperty("--pad-color");
    }
  }

  toSnapshot() {
    return {
      presetColor: this.presetColor
        ? { ...this.presetColor, rgb: [...this.presetColor.rgb] }
        : null,
      active: this.active,
      blinking: this.blinking,
      blinkPhaseOn: this.blinkPhaseOn,
      blinkStartedAt: this.blinkStartedAt,
      colorHex: this.colorHex,
      velocity: this.velocity,
      rgb: [...this.rgb],
    };
  }

  applySnapshot(saved) {
    if (!saved) return;
    this.blinkStartedAt = saved.blinkStartedAt ?? null;
    if (saved.presetColor) {
      this.setPresetColor(saved.presetColor);
    }
    this.setState(saved);
  }
}
