const MAX_SYSEX_RGB_LEDS = 64;
const SYSEX_HEADER = [0xf0, 0x00, 0x20, 0x29, 0x02, 0x18];

// Pilote le protocole matériel des LEDs et les commandes SysEx du Novation Launchpad MK2.
export default class LaunchpadLedProtocol {
  static isValidSessionLed(code) {
    return (
      Number.isInteger(code) &&
      ((code >= 11 && code <= 89 && code % 10 !== 0) ||
        (code >= 104 && code <= 111))
    );
  }

  static isControlLit(control) {
    return (
      (Boolean(control.presetColor) || control.active) &&
      (!control.blinking || control.blinkPhaseOn !== false)
    );
  }

  static clamp6BitRgb(rgb, active = true) {
    if (!active || !Array.isArray(rgb) || rgb.length !== 3) {
      return [0, 0, 0];
    }
    return rgb.map((value) => Math.max(0, Math.min(63, Math.round(value))));
  }

  // Allume ou éteint une LED sur le Launchpad MK2 (Note On / CC + SysEx RGB 0x0B).
  static sendLed(
    output,
    sysexEnabled,
    kind,
    code,
    velocity,
    channel = 1,
    { sessionCode = null, rgb = null } = {},
  ) {
    const channelNibble = Math.max(0, Math.min(15, channel - 1));
    const status = (kind === "cc" ? 0xb0 : 0x90) | channelNibble;
    const clampedVelocity = Math.max(0, Math.min(127, velocity));
    const message = [status, code & 0x7f, clampedVelocity];

    if (!output) return message;

    try {
      output.send(message);
    } catch (error) {
      console.warn("Impossible d'envoyer le message MIDI :", error);
    }

    const ledIndex = sessionCode ?? (kind === "cc" ? code : null);
    if (sysexEnabled && this.isValidSessionLed(ledIndex)) {
      const [r, g, b] = this.clamp6BitRgb(rgb, clampedVelocity > 0);

      try {
        if (clampedVelocity === 0 || (Array.isArray(rgb) && rgb.length === 3)) {
          output.send([...SYSEX_HEADER, 0x0b, ledIndex & 0x7f, r, g, b, 0xf7]);
        } else {
          output.send([
            ...SYSEX_HEADER,
            0x0a,
            ledIndex & 0x7f,
            clampedVelocity,
            0xf7,
          ]);
        }
      } catch (error) {
        console.warn("Commande SysEx LED ignorée :", error);
      }
    }

    return message;
  }

  // Synchronise un ensemble de contrôles avec le Launchpad physique (messages standard + paquets SysEx RGB 0x0B).
  static syncControls(output, sysexEnabled, controls = [], channel = 1) {
    if (!output || controls.length === 0) return;

    const channelNibble = Math.max(0, Math.min(15, channel - 1));
    for (const control of controls) {
      const isLit = this.isControlLit(control);
      const status = (control.kind === "cc" ? 0xb0 : 0x90) | channelNibble;
      const velocity = isLit
        ? Math.max(0, Math.min(127, control.velocity))
        : 0;
      try {
        output.send([status, control.code & 0x7f, velocity]);
      } catch (error) {
        console.warn("Impossible d'envoyer le message MIDI :", error);
      }
    }

    if (!sysexEnabled) return;

    // La commande SysEx RGB 0x0B du Launchpad MK2 accepte jusqu'à 78 LEDs par paquet :
    // on découpe donc les 80 contrôles en tranches de 64 maximum.
    const rgbEntries = [];
    for (const control of controls) {
      const ledIndex = control.sessionCode ?? control.code;
      if (!this.isValidSessionLed(ledIndex)) continue;
      const isLit = this.isControlLit(control);
      const [r, g, b] = this.clamp6BitRgb(control.rgb, isLit);
      rgbEntries.push([ledIndex & 0x7f, r, g, b]);
    }

    for (let i = 0; i < rgbEntries.length; i += MAX_SYSEX_RGB_LEDS) {
      const chunk = rgbEntries.slice(i, i + MAX_SYSEX_RGB_LEDS).flat();
      try {
        output.send([...SYSEX_HEADER, 0x0b, ...chunk, 0xf7]);
      } catch (error) {
        console.warn("Synchronisation SysEx RGB ignorée :", error);
      }
    }
  }

  // Bascule la disposition interne du Launchpad MK2 via SysEx (0 = Session, 1 = User 1).
  static selectHardwareLayout(output, sysexEnabled, layout = "session") {
    if (!output || !sysexEnabled) return;
    const layoutByte = layout === "drum" ? 0x01 : 0x00;
    try {
      output.send([...SYSEX_HEADER, 0x22, layoutByte, 0xf7]);
    } catch (error) {
      console.warn("Commande SysEx ignorée :", error);
    }
  }

  // Éteint toutes les LEDs physiques du contrôleur.
  static clearAllLeds(output, sysexEnabled, controls = [], channel = 1) {
    if (!output) return;

    if (sysexEnabled) {
      try {
        output.send([...SYSEX_HEADER, 0x0e, 0x00, 0xf7]);
        return;
      } catch {
        // Repli sur l'envoi individuel de vélocité 0 ci-dessous.
      }
    }

    for (const control of controls) {
      this.sendLed(output, sysexEnabled, control.kind, control.code, 0, channel);
    }
  }
}
