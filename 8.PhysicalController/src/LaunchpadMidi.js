import LaunchpadLedProtocol from "./LaunchpadLedProtocol.js";
import MidiMessageParser from "./MidiMessageParser.js";

// Gère la connexion Web MIDI avec le contrôleur physique Launchpad MK2 13
// et délègue le décodage des paquets à MidiMessageParser ainsi que le protocole LED à LaunchpadLedProtocol.
export default class LaunchpadMidi extends EventTarget {
  constructor(targetName = "Launchpad MK2 13") {
    super();
    this.targetName = targetName;
    this.midiAccess = null;
    this.input = null;
    this.output = null;
    this.selectedPortName = null;
    this.initializedPortName = null;
    this.sysexEnabled = false;
    this.attachToken = 0;

    this.onStateChange = this.handleStateChange.bind(this);
    this.onMidiMessage = this.handleMidiMessage.bind(this);
  }

  // Demande l'accès Web MIDI au navigateur (avec SysEx si autorisé, sinon standard).
  async connect() {
    if (!("requestMIDIAccess" in navigator)) {
      this.emitStatus(
        "unsupported",
        "Web MIDI non pris en charge (utilisez Chrome ou Edge)",
      );
      return false;
    }

    this.emitStatus("searching", `Recherche de ${this.targetName}…`);

    try {
      this.midiAccess = await navigator.requestMIDIAccess({ sysex: true });
      this.sysexEnabled = true;
    } catch {
      try {
        this.midiAccess = await navigator.requestMIDIAccess({ sysex: false });
        this.sysexEnabled = false;
      } catch (error) {
        this.emitStatus("error", "Accès MIDI refusé dans le navigateur");
        console.warn("Erreur d'accès Web MIDI :", error);
        return false;
      }
    }

    this.midiAccess.removeEventListener("statechange", this.onStateChange);
    this.midiAccess.addEventListener("statechange", this.onStateChange);
    await this.refreshDevices(this.selectedPortName, true);
    return Boolean(this.input || this.output);
  }

  // Regroupe les entrées et sorties MIDI disponibles par nom de périphérique.
  getAvailableDevices() {
    if (!this.midiAccess) return [];

    const byKey = new Map();

    for (const input of this.midiAccess.inputs.values()) {
      if (input.state !== "connected") continue;
      const rawName = input.name || input.id;
      const key = MidiMessageParser.normalizePortKey(rawName) || rawName;
      const entry = byKey.get(key) ?? { name: key, input: null, output: null };
      entry.input = input;
      byKey.set(key, entry);
    }

    for (const output of this.midiAccess.outputs.values()) {
      if (output.state !== "connected") continue;
      const rawName = output.name || output.id;
      const key = MidiMessageParser.normalizePortKey(rawName) || rawName;
      const entry = byKey.get(key) ?? { name: key, input: null, output: null };
      entry.output = output;
      byKey.set(key, entry);
    }

    return [...byKey.values()];
  }

  // Sélectionne automatiquement "Launchpad MK2 13" (ou un port choisi manuellement).
  async refreshDevices(preferredName = this.selectedPortName, forceInit = false) {
    const devices = this.getAvailableDevices();
    const targetLower = this.targetName.toLowerCase();

    const pickBest = (predicate) =>
      devices.find((d) => d.input && d.output && predicate(d)) ??
      devices.find(predicate) ??
      null;

    let chosen = null;

    if (preferredName) {
      chosen = devices.find((device) => device.name === preferredName) ?? null;
    }

    if (!chosen) {
      chosen =
        pickBest((device) => device.name.toLowerCase() === targetLower) ??
        pickBest((device) => device.name.toLowerCase().includes(targetLower)) ??
        pickBest((device) => device.name.toLowerCase().includes("launchpad mk2")) ??
        pickBest((device) => device.name.toLowerCase().includes("launchpad")) ??
        pickBest(() => true);
    }

    await this.attachDevice(chosen, devices, forceInit);
  }

  selectDevice(portName) {
    this.selectedPortName = portName || null;
    void this.refreshDevices(this.selectedPortName, true);
  }

  async attachDevice(device, devices = this.getAvailableDevices(), forceInit = false) {
    const token = ++this.attachToken;
    const nextInput = device?.input ?? null;
    const nextOutput = device?.output ?? null;
    const nextPortName = device?.name ?? null;

    if (forceInit) {
      this.initializedPortName = null;
    }

    const portsChanged =
      nextInput !== this.input ||
      nextOutput !== this.output ||
      nextPortName !== this.selectedPortName;

    if (this.input && this.input !== nextInput) {
      this.input.removeEventListener("midimessage", this.onMidiMessage);
      this.input.onmidimessage = null;
    }

    this.input = nextInput;
    this.output = nextOutput;
    this.selectedPortName = nextPortName;

    const needsOpen =
      forceInit || portsChanged || nextPortName !== this.initializedPortName;
    const openTasks = [];

    if (this.input) {
      this.input.removeEventListener("midimessage", this.onMidiMessage);
      this.input.addEventListener("midimessage", this.onMidiMessage);
      if (
        needsOpen &&
        this.input.connection !== "open" &&
        typeof this.input.open === "function"
      ) {
        openTasks.push(this.input.open().catch(() => {}));
      }
    }

    if (
      this.output &&
      needsOpen &&
      this.output.connection !== "open" &&
      typeof this.output.open === "function"
    ) {
      openTasks.push(this.output.open().catch(() => {}));
    }

    if (openTasks.length > 0) {
      await Promise.all(openTasks);
      if (token !== this.attachToken) return;
    }

    const deviceChanged = nextPortName !== this.initializedPortName;
    this.initializedPortName = nextPortName;

    if (device) {
      const isExactTarget = device.name
        .toLowerCase()
        .includes(this.targetName.toLowerCase());
      const label = isExactTarget
        ? `${device.name} connecté`
        : `Connecté à ${device.name}`;
      this.emitStatus(
        "connected",
        label,
        this.getAvailableDevices(),
        deviceChanged,
      );
    } else {
      this.emitStatus(
        "disconnected",
        `${this.targetName} non détecté (mode simulation actif)`,
        devices,
        deviceChanged,
      );
    }
  }

  handleStateChange() {
    void this.refreshDevices();
  }

  handleMidiMessage(event) {
    const portName = this.input?.name ?? this.targetName;
    const messages = MidiMessageParser.parsePacket(event.data, portName);
    for (const detail of messages) {
      this.dispatchEvent(new CustomEvent("midi-message", { detail }));
    }
  }

  isValidSessionLed(code) {
    return LaunchpadLedProtocol.isValidSessionLed(code);
  }

  sendLed(kind, code, velocity, channel = 1, options = {}) {
    return LaunchpadLedProtocol.sendLed(
      this.output,
      this.sysexEnabled,
      kind,
      code,
      velocity,
      channel,
      options,
    );
  }

  syncControls(controls = [], channel = 1) {
    LaunchpadLedProtocol.syncControls(
      this.output,
      this.sysexEnabled,
      controls,
      channel,
    );
  }

  selectHardwareLayout(layout = "session") {
    LaunchpadLedProtocol.selectHardwareLayout(
      this.output,
      this.sysexEnabled,
      layout,
    );
  }

  clearAllLeds(controls = [], channel = 1) {
    LaunchpadLedProtocol.clearAllLeds(
      this.output,
      this.sysexEnabled,
      controls,
      channel,
    );
  }

  emitStatus(
    state,
    message,
    devices = this.getAvailableDevices(),
    deviceChanged = true,
  ) {
    this.dispatchEvent(
      new CustomEvent("status-change", {
        detail: {
          state,
          message,
          devices,
          selectedPortName: this.selectedPortName,
          hasOutput: Boolean(this.output),
          sysexEnabled: this.sysexEnabled,
          deviceChanged,
        },
      }),
    );
  }

  dispose() {
    this.attachToken += 1;
    if (this.input) {
      this.input.removeEventListener("midimessage", this.onMidiMessage);
      this.input.onmidimessage = null;
    }
    if (this.midiAccess) {
      this.midiAccess.removeEventListener("statechange", this.onStateChange);
    }
  }
}
